import { useCallback, useEffect, useState } from 'react';

import { defineMessages, useIntl } from 'react-intl';

import { Helmet } from '@unhead/react/helmet';

import LockIcon from '@/material-icons/400-24px/lock-fill.svg?react';
import { Button } from 'mastodon/components/button';
import { Column } from 'mastodon/components/column';
import { ColumnHeader } from 'mastodon/components/column_header';
import { useAccount } from 'mastodon/hooks/useAccount';
import { useCurrentAccountId } from 'mastodon/hooks/useAccountId';
import { domain, getAccessToken, portableBridge } from 'mastodon/initial_state';

import type { Chat, Core, Message, RoomInfo } from './types';

const messages = defineMessages({
  heading: { id: 'column.encrypted', defaultMessage: 'Encrypted' },
});

let loading: Promise<Core> | undefined;

/**
 * The encrypted chat core, built by `matrix-sdk/build.sh` into `public/`.
 * Loaded with a module script rather than imported, so that Vite never sees
 * the 40MB of wasm and generated bindings behind it; the script leaves
 * itself on `globalThis.__matrixCore`.
 */
function loadCore(): Promise<Core> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = '/matrix-sdk/core.js';
    script.onload = () => {
      resolve((globalThis as { __matrixCore?: Core }).__matrixCore as Core);
    };
    script.onerror = () => {
      reject(new Error('The encrypted chat core is not built'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

const pad = { padding: 15 };
const row = { display: 'flex', gap: 8, marginBottom: 12 };

/*
 * ponytail: the column's own strings are not translatable, and it is styled
 * inline; both want doing properly before anyone but a demo sees it.
 */
const Encrypted: React.FC<{ multiColumn: boolean }> = ({ multiColumn }) => {
  const intl = useIntl();
  const username = useAccount(useCurrentAccountId())?.username;
  const [chat, setChat] = useState<Chat>();
  const [error, setError] = useState<string>();
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [roomId, setRoomId] = useState<string>();
  const [shown, setShown] = useState<Message[]>([]);
  const [handle, setHandle] = useState('');
  const [text, setText] = useState('');
  const [key, setKey] = useState('');
  const [, setTick] = useState(0);

  const fail = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
  }, []);

  useEffect(() => {
    if (!username) return;
    loadCore()
      .then((core) =>
        core.start({
          server: window.location.origin,
          acct: `${username}@${domain}`,
          token: getAccessToken() ?? '',
          bridge: portableBridge ?? undefined,
        }),
      )
      .then(setChat)
      .catch(fail);
  }, [username, fail]);

  useEffect(() => {
    if (!chat) return;
    const refresh = () => {
      setTick((n) => n + 1);
      // A room with nobody else in it is not a chat (hadron keeps one of
      // its own per account).
      void chat
        .rooms()
        .then((all) => all.filter((r) => r.others.length > 0))
        .then(setRooms, fail);
      if (roomId) setShown(chat.messages(roomId));
    };
    refresh();
    return chat.subscribe(refresh);
  }, [chat, roomId, fail]);

  const open = useCallback(
    (id: string) => {
      chat?.open(id).then(() => {
        setRoomId(id);
      }, fail);
    },
    [chat, fail],
  );

  const start = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      if (!chat || !handle) return;
      // user@domain, or the Matrix ID of someone on another network.
      const peer = handle.includes(':') ? handle : handle.replace(/^@/, '');
      setError(undefined);
      // Someone already in the room is invited to it; otherwise a new chat.
      (roomId ? chat.invite(roomId, peer) : chat.chatWith(peer).then(open))
        .then(() => {
          setHandle('');
        })
        .catch(fail);
    },
    [chat, handle, roomId, open, fail],
  );

  const send = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      if (!chat || !roomId || !text) return;
      chat.send(roomId, text).catch(fail);
      setText('');
    },
    [chat, roomId, text, fail],
  );

  const unlock = useCallback(
    (e: React.SyntheticEvent) => {
      e.preventDefault();
      chat?.unlock(key || undefined).catch(fail);
    },
    [chat, key, fail],
  );

  const back = useCallback(() => {
    setRoomId(undefined);
  }, []);
  const onHandle = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setHandle(e.target.value);
  }, []);
  const onText = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setText(e.target.value);
  }, []);
  const onKey = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setKey(e.target.value);
  }, []);

  const room = rooms.find((r) => r.id === roomId);
  let body;
  if (!chat) {
    body = <p>{error ? '' : 'Starting…'}</p>;
  } else if (chat.locked()) {
    body = (
      <form onSubmit={unlock}>
        <p style={{ marginBottom: 12 }}>
          This account has encrypted chats on another device. Enter its recovery
          key to use them here, or leave it empty to start again without them.
        </p>
        <div style={row}>
          <input
            className='setting-text'
            data-testid='encrypted-key-input'
            placeholder='Recovery key'
            value={key}
            onChange={onKey}
          />
          <Button type='submit' compact>
            {key ? 'Unlock' : 'Start again'}
          </Button>
        </div>
      </form>
    );
  } else {
    body = (
      <>
        {room && (
          <p style={{ marginBottom: 12 }}>
            <Button onClick={back} secondary compact>
              Back
            </Button>{' '}
            <strong data-testid='encrypted-members'>
              {room.others.join(', ')}
            </strong>
          </p>
        )}
        <form onSubmit={start} style={row}>
          <input
            className='setting-text'
            data-testid='encrypted-handle-input'
            placeholder={
              room ? 'Add user@domain' : 'Chat with user@domain or @user:server'
            }
            value={handle}
            onChange={onHandle}
          />
          <Button type='submit' compact data-testid='encrypted-handle-btn'>
            {room ? 'Add' : 'Chat'}
          </Button>
        </form>
        {!room &&
          rooms.map((r) => (
            <p key={r.id} style={{ marginBottom: 8 }}>
              <Button
                // eslint-disable-next-line react/jsx-no-bind
                onClick={() => {
                  open(r.id);
                }}
                secondary
                compact
                data-testid='encrypted-room'
              >
                {r.invited ? 'Accept: ' : ''}
                {r.others.join(', ')}
              </Button>
            </p>
          ))}
        {room && (
          <>
            <div data-testid='encrypted-messages'>
              {shown.map((m) => (
                <p key={m.key} style={{ marginBottom: 8 }}>
                  <strong>{m.mine ? 'You' : m.sender}</strong>:{' '}
                  {m.body ?? <em>Unable to decrypt</em>}
                </p>
              ))}
            </div>
            <form onSubmit={send} style={row}>
              <input
                className='setting-text'
                data-testid='encrypted-message-input'
                placeholder='Write an encrypted message'
                value={text}
                onChange={onText}
              />
              <Button type='submit' compact data-testid='encrypted-send-btn'>
                Send
              </Button>
            </form>
          </>
        )}
        {!room && chat.recoveryKey() && (
          <details>
            <summary>Recovery key</summary>
            <code data-testid='encrypted-recovery-key'>
              {chat.recoveryKey()}
            </code>
          </details>
        )}
      </>
    );
  }

  return (
    <Column
      bindToDocument={!multiColumn}
      label={intl.formatMessage(messages.heading)}
    >
      <ColumnHeader
        icon='lock'
        iconComponent={LockIcon}
        title={intl.formatMessage(messages.heading)}
        multiColumn={multiColumn}
      />
      <div style={pad}>
        <p style={{ marginBottom: 12, opacity: 0.7 }}>
          End-to-end encrypted, over this server and ActivityPub.
        </p>
        {error && (
          <p role='alert' data-testid='encrypted-error' style={row}>
            Error: {error}
          </p>
        )}
        {body}
      </div>
      <Helmet>
        <title>{intl.formatMessage(messages.heading)}</title>
        <meta name='robots' content='noindex' />
      </Helmet>
    </Column>
  );
};

// eslint-disable-next-line import/no-default-export
export default Encrypted;
