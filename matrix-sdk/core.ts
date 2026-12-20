/**
 * End-to-end encrypted chat for the web client's "Encrypted" column: the
 * matrix rust SDK (wasm), carrying its rooms over this Mastodon server and
 * ActivityPub rather than a Matrix homeserver (see PORTABLE.md).
 *
 * This file is not part of the Vite bundle. `build.sh` bundles it, with the
 * SDK's generated bindings, into `public/matrix-sdk/core.js`, which the
 * column loads at runtime (`app/javascript/mastodon/features/encrypted`).
 * Everything crossing that boundary is plain data. It is the Bluesky app's
 * core (social-app `matrix-sdk/core.ts`) with the transport changed.
 */
import {
  ClientBuilder,
  type ClientInterface,
  IndexedDbStoreBuilder,
  initPlatform,
  LogLevel,
  Membership,
  MessageType,
  MsgLikeKind,
  SlidingSyncVersion,
  type TimelineDiff,
  TimelineDiff_Tags,
  type TimelineInterface,
  TimelineItemContent,
  type TimelineItemInterface,
  uniffiInitAsync,
} from '../../aurora-tachyon/src/index.web';
import {
  type Chat,
  type Message,
  type Options,
  type RoomInfo,
} from '../app/javascript/mastodon/features/encrypted/types';

/** The server name of every ActivityPub user's Matrix id (SDK: `activitypub::DOMAIN`). */
const DOMAIN = 'activitypub.invalid';
/** The server name of every atproto user's Matrix id (SDK: `atproto::DOMAIN`). */
const ATPROTO_DOMAIN = 'plc.atproto.invalid';
/** No homeserver: nothing listens here. */
const NO_HOMESERVER = 'http://127.0.0.1:9';

/*
 * People are handles (user@domain) to the app and Matrix IDs to the SDK:
 * alice@example.social is @alice.example.social:activitypub.invalid (the
 * first dot ends the name, as in the SDK's `user_of_acct`).
 */
const userOf = (acct: string) => {
  const [name, domain] = acct.replace(/^@/, '').toLowerCase().split('@');
  return `@${name}.${(domain ?? '').replace(':', '/')}:${DOMAIN}`;
};
const handleOf = (userId: string) =>
  userId.endsWith(`:${DOMAIN}`)
    ? userId
        .slice(1, -DOMAIN.length - 1)
        .replace('.', '@')
        .replace('/', ':')
    : userId;

function deviceIdFor(acct: string): string {
  const key = `tachyon-activitypub-device:${acct}`;
  let id = localStorage.getItem(key);
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    id = Array.from(bytes, (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[b % 26]).join(
      '',
    );
    localStorage.setItem(key, id);
  }
  return id;
}

/** Mirror the SDK's positional timeline diffs into `items`. */
function apply(items: TimelineItemInterface[], diffs: TimelineDiff[]) {
  for (const d of diffs) {
    switch (d.tag) {
      case TimelineDiff_Tags.Set:
        items[d.inner.index] = d.inner.value;
        break;
      case TimelineDiff_Tags.PushBack:
        items.push(d.inner.value);
        break;
      case TimelineDiff_Tags.PushFront:
        items.unshift(d.inner.value);
        break;
      case TimelineDiff_Tags.Clear:
        items.length = 0;
        break;
      case TimelineDiff_Tags.PopFront:
        items.shift();
        break;
      case TimelineDiff_Tags.PopBack:
        items.pop();
        break;
      case TimelineDiff_Tags.Insert:
        items.splice(d.inner.index, 0, d.inner.value);
        break;
      case TimelineDiff_Tags.Remove:
        items.splice(d.inner.index, 1);
        break;
      case TimelineDiff_Tags.Truncate:
        items.length = d.inner.length;
        break;
      case TimelineDiff_Tags.Reset:
        items.splice(0, items.length, ...d.inner.values);
        break;
      case TimelineDiff_Tags.Append:
        items.push(...d.inner.values);
        break;
    }
  }
}

let initialised: Promise<void> | undefined;

/**
 * One client per account for the life of the page. A second one on the same
 * device and store would race the first for every inbound message (each
 * Olm message decrypts once), so the screen remounting must find the one
 * already running.
 */
const running = new Map<string, Promise<Chat>>();

export function start(options: Options): Promise<Chat> {
  let chat = running.get(options.acct);
  if (!chat) {
    // The SDK's errors carry what went wrong in a field, not their message.
    chat = begin(options).catch((e: unknown) => {
      const msg = (e as { inner?: { msg?: string } })?.inner?.msg;
      console.error('matrix core failed to start', msg ?? e);
      throw msg ? new Error(msg) : e;
    });
    running.set(options.acct, chat);
    chat.catch(() => running.delete(options.acct));
  }
  return chat;
}

async function begin(options: Options): Promise<Chat> {
  initialised ??= uniffiInitAsync().then(() => {
    initPlatform(
      {
        logLevel: LogLevel.Info,
        traceLogPacks: [],
        extraTargets: ['matrix_sdk::photon'],
        writeToStdoutOrSystem: true,
        writeToFiles: undefined,
      },
      true,
    );
  });
  await initialised;

  const { server, acct, token } = options;
  // The navigator can keep several instances of the screen mounted.
  const listeners = new Set<() => void>();
  const onChange = () => listeners.forEach((listener) => listener());
  const me = userOf(acct);
  const trimmed = (url: string) => url.replace(/\/$/, '');
  const plc = trimmed(options.plc ?? 'https://plc.directory');
  const atproto = trimmed(options.atproto ?? 'https://public.api.bsky.app');

  /*
   * How to show someone: an ActivityPub user by handle, an atproto user by
   * theirs once the PLC directory has said what it is (their Matrix ID
   * until then), anyone else by Matrix ID.
   */
  // ponytail: the handle is the DID document's word; check that the handle
  // leads back to the DID before trusting it for more than display.
  const names = new Map<string, string>();
  const nameOf = (userId: string) => {
    if (!userId.endsWith(`:${ATPROTO_DOMAIN}`)) return handleOf(userId);
    const known = names.get(userId);
    if (known === undefined) {
      names.set(userId, userId);
      void fetch(`${plc}/did:plc:${userId.slice(1).split(':')[0]}`)
        .then((r) => r.json())
        .then((doc: { alsoKnownAs?: string[] }) => {
          const handle = doc.alsoKnownAs?.[0]?.replace(/^at:\/\//, '');
          if (handle) {
            names.set(userId, `@${handle}`);
            onChange();
          }
        })
        .catch(() => {});
    }
    return known ?? userId;
  };

  /*
   * Who a typed name means: user@domain, a Matrix ID (@user:server), or an
   * atproto handle (alice.bsky.social); the last two need a bridge.
   */
  const resolve = async (peer: string) => {
    const name = peer.trim().replace(/^@/, '');
    if (name.includes('@')) return userOf(name);
    if (peer.trim().startsWith('@') && name.includes(':')) return peer.trim();
    const url = `${atproto}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(name)}`;
    const { did } = (await (await fetch(url)).json()) as { did?: string };
    if (!did?.startsWith('did:plc:')) throw new Error(`No one is ${name}`);
    return `@${did.slice('did:plc:'.length)}:${ATPROTO_DOMAIN}`;
  };
  // ponytail: the store is not encrypted at rest (no passphrase); it would
  // sit in the same origin's storage as the store anyway. Key it from the
  // OS keychain on native.
  const client: ClientInterface = await new ClientBuilder()
    .indexeddbStore(new IndexedDbStoreBuilder(`tachyon-activitypub-${acct}`))
    // photonEnable sets cross-signing up once the transport can publish it.
    .autoEnableCrossSigning(false)
    .homeserverUrl(NO_HOMESERVER)
    .build();
  await client.restoreSession({
    accessToken: 'activitypub',
    refreshToken: undefined,
    userId: me,
    deviceId: deviceIdFor(acct),
    homeserverUrl: NO_HOMESERVER,
    oauthData: undefined,
    slidingSyncVersion: SlidingSyncVersion.Stable,
  });
  await client.photonConnectActivitypub(server, acct, token, options.bridge);
  // No homeserver, so no arbiter: forks resolve by epoch id.
  client.photonSetArbiterRooms(false);
  // Built for what it sets up (the event cache); never started, as there is
  // nothing to sync with.
  const syncService = await client.syncService().withOfflineMode().finish();
  syncService.roomListService();

  const resync = () =>
    client.photonResync().catch((e) => console.warn('photon resync failed', e));

  /*
   * The account's devices share one identity, which the first makes and the
   * rest are given with the recovery key (Matrix secret storage, kept as
   * account data on the server).
   *
   * ponytail: the key is kept in localStorage so it can be shown again; it
   * guards nothing the unencrypted store beside it does not already hold.
   */
  const KEY = `tachyon-activitypub-recovery:${acct}`;
  let locked = await client.photonNeedsRecovery();
  /** Set the identity up (a new one, unless this device has one) and go. */
  async function enable() {
    await client.photonEnable(true);
    if (!localStorage.getItem(KEY)) {
      localStorage.setItem(KEY, await client.photonCreateRecoveryKey());
    }
    locked = false;
    void resync();
    setInterval(() => void resync(), 60_000);
  }
  if (!locked) await enable();
  // ponytail: rooms are polled; the room list service would push changes,
  // but it waits on a sync that never comes.
  setInterval(onChange, 1000);

  const timelines = new Map<
    string,
    {
      timeline: TimelineInterface;
      items: TimelineItemInterface[];
      listening: unknown;
      typing: string[];
      typingListening: unknown;
    }
  >();

  async function follow(roomId: string) {
    const existing = timelines.get(roomId);
    if (existing) return existing;
    const room = client.getRoom(roomId);
    if (!room) throw new Error(`no room ${roomId}`);
    const entry = {
      timeline: await room.timeline(),
      items: [] as TimelineItemInterface[],
      listening: undefined as unknown,
      typing: [] as string[],
      typingListening: undefined as unknown,
    };
    timelines.set(roomId, entry);
    /*
     * Held on to for good: the listener is cancelled when its handle is
     * garbage collected.
     */
    entry.listening = await entry.timeline.addListener({
      onUpdate: (diffs: TimelineDiff[]) => {
        apply(entry.items, diffs);
        onChange();
      },
    });
    entry.typingListening = room.subscribeToTypingNotifications({
      call: (userIds: string[]) => {
        entry.typing = userIds.filter((u) => u !== me).map(handleOf);
        onChange();
      },
    });
    return entry;
  }

  /** The Matrix IDs of everyone in the room but us. */
  async function others(roomId: string): Promise<string[]> {
    const room = client.getRoom(roomId);
    if (!room) return [];
    const out: string[] = [];
    const iter = await room.members();
    for (;;) {
      const chunk = iter.nextChunk(50);
      if (!chunk || chunk.length === 0) break;
      for (const m of chunk) {
        const tag = (m.membership as { tag?: string }).tag;
        if (m.userId !== me && (tag === 'Join' || tag === 'Invite')) {
          out.push(m.userId);
        }
      }
    }
    return out;
  }

  const chat: Chat = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async rooms() {
      const out: RoomInfo[] = [];
      for (const room of client.rooms()) {
        const membership = room.membership();
        if (
          membership !== Membership.Joined &&
          membership !== Membership.Invited
        ) {
          continue;
        }
        const invited = membership === Membership.Invited;
        out.push({
          id: room.id(),
          invited,
          // An invite carries the inviter, not the member list.
          others: invited
            ? [(await room.inviter())?.userId].flatMap((u) =>
                u ? [nameOf(u)] : [],
              )
            : (await others(room.id()).catch(() => [])).map(nameOf),
        });
      }
      return out;
    },

    async open(roomId) {
      const room = client.getRoom(roomId);
      if (!room) throw new Error(`no room ${roomId}`);
      if (room.membership() === Membership.Invited) await room.join();
      await follow(roomId);
    },

    messages(roomId) {
      const out: Message[] = [];
      for (const item of timelines.get(roomId)?.items ?? []) {
        const event = item.asEvent();
        if (!event || !TimelineItemContent.MsgLike.instanceOf(event.content)) {
          continue;
        }
        const kind = event.content.inner.content.kind;
        let body: string | undefined;
        if (MsgLikeKind.Message.instanceOf(kind)) {
          const type = kind.inner.content.msgType;
          if (!MessageType.Text.instanceOf(type)) continue;
          body = type.inner.content.body;
        } else if (!MsgLikeKind.UnableToDecrypt.instanceOf(kind)) {
          continue;
        }
        out.push({
          key: item.uniqueId().id,
          sender: nameOf(event.sender),
          mine: event.isOwn,
          body,
          ts: Number(event.timestamp),
        });
      }
      return out;
    },

    async send(roomId, text) {
      const { timeline } = await follow(roomId);
      const content = timeline.createMessageContent(
        MessageType.Text.new({ content: { body: text, formatted: undefined } }),
      );
      if (!content) throw new Error('createMessageContent failed');
      await timeline.send(content);
    },

    setTyping(roomId, typing) {
      // Best effort, and the SDK spaces repeats out itself.
      void client
        .getRoom(roomId)
        ?.typingNotice(typing)
        .catch(() => {});
    },

    typing: (roomId) => timelines.get(roomId)?.typing ?? [],

    async chatWith(peer) {
      const user = await resolve(peer);
      for (const room of client.rooms()) {
        if (room.membership() !== Membership.Joined) continue;
        const members = await others(room.id()).catch(() => []);
        if (members.length === 1 && members[0] === user) return room.id();
      }
      const roomId = await client.photonCreateRoom(undefined);
      await client.getRoom(roomId)!.inviteUserById(user);
      await follow(roomId);
      return roomId;
    },

    async invite(roomId, peer) {
      await client.getRoom(roomId)!.inviteUserById(await resolve(peer));
      onChange();
    },

    async canChat(peer) {
      // ponytail: anyone who can be named is taken on trust; the invite
      // fails if they have no keys.
      try {
        const user = await resolve(peer);
        return user.endsWith(`:${DOMAIN}`) || Boolean(options.bridge);
      } catch {
        return false;
      }
    },

    locked: () => locked,

    async unlock(recoveryKey) {
      if (recoveryKey) {
        await client.photonRecover(recoveryKey.trim());
        localStorage.setItem(KEY, recoveryKey.trim());
      } else {
        /*
         * ponytail: the account's other devices stay published (the server
         * has no call to delete a device), so someone who has not met this
         * identity may still invite the old one. Add DELETE devices/<id>.
         */
        localStorage.removeItem(KEY);
      }
      await enable();
      onChange();
    },

    recoveryKey: () => localStorage.getItem(KEY) ?? undefined,
  };
  return chat;
}

/* How the column's loader finds us. */
(globalThis as { __matrixCore?: unknown }).__matrixCore = { start };
