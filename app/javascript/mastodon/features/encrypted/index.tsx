import { Fragment, useCallback, useEffect, useState } from 'react';

import { defineMessages, useIntl } from 'react-intl';

import { Helmet } from '@unhead/react/helmet';

import ArrowBackIcon from '@/material-icons/400-24px/arrow_back.svg?react';
import LockIcon from '@/material-icons/400-24px/lock-fill.svg?react';
import { Button } from 'mastodon/components/button';
import { Column } from 'mastodon/components/column';
import { ColumnHeader } from 'mastodon/components/column_header';
import { IconButton } from 'mastodon/components/icon_button';
import { useAccount } from 'mastodon/hooks/useAccount';
import { useCurrentAccountId } from 'mastodon/hooks/useAccountId';
import {
  domain,
  getAccessToken,
  portableAtproto,
  portableBridge,
  portablePlc,
} from 'mastodon/initial_state';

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

/*
 * Mastodon has no chat view (its private mentions are a list of threads of
 * posts), so the list of chats borrows that list's look and the lists
 * page's form, and a chat is bubbles in the theme's own colours.
 */
// ponytail: the column's own strings are not translatable, and the bubbles
// are styled inline; both want doing properly before anyone but a demo
// sees it.
const pad = { padding: 15 };
const row = { display: 'flex', gap: 8, marginBottom: 12 };
const top = { borderTop: '1px solid var(--color-border-primary)' };
const bar: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '10px 15px',
};
const names: React.CSSProperties = {
  flex: 1,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};
const thread: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: 15,
  minHeight: 240,
};
const bubble: React.CSSProperties = {
  maxWidth: '75%',
  padding: '8px 12px',
  borderRadius: 18,
  overflowWrap: 'anywhere',
  fontSize: 15,
  lineHeight: '20px',
};
const mine: React.CSSProperties = {
  ...bubble,
  alignSelf: 'flex-end',
  background: 'var(--color-bg-brand-base)',
  color: 'var(--color-text-on-brand-base)',
};
const theirs: React.CSSProperties = {
  ...bubble,
  alignSelf: 'flex-start',
  background: 'var(--color-bg-secondary)',
  color: 'var(--color-text-primary)',
};
const label: React.CSSProperties = {
  marginTop: 8,
  paddingInlineStart: 12,
  fontSize: 13,
  color: 'var(--color-text-secondary)',
};
const item: React.CSSProperties = {
  width: '100%',
  textAlign: 'start',
  background: 'transparent',
  borderWidth: '0 0 1px',
  color: 'inherit',
  font: 'inherit',
  cursor: 'pointer',
};
const initial: React.CSSProperties = {
  width: 46,
  height: 46,
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 20,
  fontWeight: 600,
  background: 'var(--color-bg-brand-softest)',
  color: 'var(--color-text-brand)',
};
const grow = { flex: '1 1 auto' };
const wide: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '9px 12px',
  borderRadius: 8,
  border: '1px solid var(--color-border-primary)',
  background: 'var(--color-bg-secondary)',
  color: 'var(--color-text-primary)',
  fontSize: 15,
};
const primary = { color: 'var(--color-text-primary)' };
const secondary = { color: 'var(--color-text-secondary)', fontSize: 15 };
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
          plc: portablePlc ?? undefined,
          atproto: portableAtproto ?? undefined,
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
      const peer = handle.trim();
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
    body = <p style={pad}>{error ? '' : 'Starting…'}</p>;
  } else if (chat.locked()) {
    body = (
      <form onSubmit={unlock} style={pad}>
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
    body = room ? (
      <>
        <div style={bar}>
          <IconButton
            icon='back'
            iconComponent={ArrowBackIcon}
            title='Back'
            onClick={back}
          />
          <strong data-testid='encrypted-members' style={names}>
            {room.others.join(', ')}
          </strong>
        </div>
        <div data-testid='encrypted-messages' style={thread}>
          {shown.map((m, i) => {
            const before = shown[i - 1];
            const named = !m.mine && (before?.mine ?? true);
            return (
              <Fragment key={m.key}>
                {(named || (!m.mine && before?.sender !== m.sender)) && (
                  <span style={label}>{m.sender}</span>
                )}
                <div
                  style={m.mine ? mine : theirs}
                  title={new Date(m.ts).toLocaleString()}
                >
                  {m.body ?? <em>Unable to decrypt</em>}
                </div>
              </Fragment>
            );
          })}
        </div>
        <form className='column-inline-form' onSubmit={send} style={top}>
          <div style={grow}>
            <input
              style={wide}
              data-testid='encrypted-message-input'
              placeholder='Write an encrypted message'
              aria-label='Write an encrypted message'
              value={text}
              onChange={onText}
            />
          </div>
          <Button type='submit' compact data-testid='encrypted-send-btn'>
            Send
          </Button>
        </form>
        <form className='column-inline-form' onSubmit={start}>
          <div style={grow}>
            <input
              style={wide}
              data-testid='encrypted-handle-input'
              placeholder='Add user@domain'
              aria-label='Add user@domain'
              value={handle}
              onChange={onHandle}
            />
          </div>
          <Button
            type='submit'
            secondary
            compact
            data-testid='encrypted-handle-btn'
          >
            Add
          </Button>
        </form>
      </>
    ) : (
      <>
        <form className='column-inline-form' onSubmit={start} style={top}>
          <div style={grow}>
            <input
              style={wide}
              data-testid='encrypted-handle-input'
              placeholder='user@domain, alice.bsky.social or @user:server'
              aria-label='user@domain, alice.bsky.social or @user:server'
              value={handle}
              onChange={onHandle}
            />
          </div>
          <Button type='submit' compact data-testid='encrypted-handle-btn'>
            Chat
          </Button>
        </form>
        {rooms.map((r) => (
          <button
            key={r.id}
            type='button'
            className='conversation focusable'
            style={item}
            // eslint-disable-next-line react/jsx-no-bind
            onClick={() => {
              open(r.id);
            }}
            data-testid='encrypted-room'
          >
            <div className='conversation__avatar'>
              <div style={initial}>
                {(r.others[0] ?? '?').replace(/^@/, '').charAt(0)}
              </div>
            </div>
            <div className='conversation__content'>
              <div className='conversation__content__names'>
                <strong style={primary}>{r.others.join(', ')}</strong>
              </div>
              <div style={secondary}>
                {r.invited ? 'Invitation: open to accept' : 'Encrypted chat'}
              </div>
            </div>
          </button>
        ))}
        {rooms.length === 0 && (
          <div className='empty-column-indicator'>
            No encrypted chats yet. Start one with someone above.
          </div>
        )}
        {chat.recoveryKey() && (
          <details style={pad}>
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
      {error && (
        <p role='alert' data-testid='encrypted-error' style={pad}>
          Error: {error}
        </p>
      )}
      {body}
      <Helmet>
        <title>{intl.formatMessage(messages.heading)}</title>
        <meta name='robots' content='noindex' />
      </Helmet>
    </Column>
  );
};

// eslint-disable-next-line import/no-default-export
export default Encrypted;
