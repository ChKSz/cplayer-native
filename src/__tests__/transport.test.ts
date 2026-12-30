import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  nativeFetch,
  resolveShortLinkRedirect,
  type CPlayerNativeHttpApi,
  type NativeHttpCallbacks,
} from '../services/transport';
import { extractQqShortLink, MusicService, qqPlaylistId } from '../services/musicApi';

interface RecordedNativeCall {
  reqId: string;
  url: string;
  method: string;
  headersJson: string;
  hasBody: boolean;
  body: string;
  rejectRedirects: boolean;
}

interface MockWindow {
  localStorage?: Storage;
  CPlayerNativeHttp?: CPlayerNativeHttpApi;
  __cplayerNativeHttp?: NativeHttpCallbacks;
  __TAURI_INTERNALS__?: unknown;
}

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const originalFetch = globalThis.fetch;

function createStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  } as Storage;
}

function installMockWindow(mockWin: MockWindow) {
  Object.defineProperty(globalThis, 'window', {
    value: mockWin,
    configurable: true,
    writable: true,
  });
}

function createNativeHttpStub(
  onRequest?: (call: RecordedNativeCall, win: MockWindow) => void,
) {
  const calls: RecordedNativeCall[] = [];
  const abortedIds: string[] = [];
  const mockWin: MockWindow = {};

  mockWin.CPlayerNativeHttp = {
    isAvailable: () => true,
    request: (reqId, url, method, headersJson, hasBody, body, rejectRedirects) => {
      const call: RecordedNativeCall = {
        reqId,
        url,
        method,
        headersJson,
        hasBody,
        body,
        rejectRedirects,
      };
      calls.push(call);
      onRequest?.(call, mockWin);
    },
    abort: (reqId) => {
      abortedIds.push(reqId);
    },
  };

  installMockWindow(mockWin);
  return { calls, abortedIds, mockWin };
}

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
  if (originalLocalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDescriptor);
  } else {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('nativeFetch multi-mode HTTP transport', () => {
  it('routes through CPlayerNativeHttp forwarding method, headers, body flags, and rejectRedirects', async () => {
    const { calls } = createNativeHttpStub((call, win) => {
      queueMicrotask(() => {
        win.__cplayerNativeHttp?.onResolve(
          call.reqId,
          JSON.stringify({
            status: 200,
            headers: { 'content-type': 'application/json', 'x-trace': 'ok' },
            body: JSON.stringify({ ok: true }),
          }),
        );
      });
    });

    const resWithBody = await nativeFetch('https://sync.chksz.top/api/v1/player/token', {
      method: 'post',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer session-token',
      },
      body: JSON.stringify({ challenge: 'abc' }),
    });

    expect(calls[0]).toMatchObject({
      url: 'https://sync.chksz.top/api/v1/player/token',
      method: 'POST',
      hasBody: true,
      body: '{"challenge":"abc"}',
      rejectRedirects: true,
    });
    expect(JSON.parse(calls[0].headersJson)).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer session-token',
    });
    expect(resWithBody.status).toBe(200);
    expect(resWithBody.headers.get('x-trace')).toBe('ok');
    expect(await resWithBody.json()).toEqual({ ok: true });

    const resWithoutBody = await nativeFetch('https://sync.chksz.top/api/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer session-token' },
    });

    expect(calls[1]).toMatchObject({
      url: 'https://sync.chksz.top/api/v1/auth/logout',
      method: 'POST',
      hasBody: false,
      body: '',
      rejectRedirects: false,
    });
    expect(resWithoutBody.status).toBe(200);
  });

  it('constructs null-body Response cleanly for 204 and 304 statuses', async () => {
    const statuses = [204, 304];
    let idx = 0;
    createNativeHttpStub((call, win) => {
      const status = statuses[idx++];
      queueMicrotask(() => {
        win.__cplayerNativeHttp?.onResolve(
          call.reqId,
          JSON.stringify({ status, headers: { etag: '"v1"' }, body: '' }),
        );
      });
    });

    const r204 = await nativeFetch('https://api.chksz.com/api/163_search');
    expect(r204.status).toBe(204);
    expect(r204.body).toBeNull();
    expect(r204.headers.get('etag')).toBe('"v1"');

    const r304 = await nativeFetch('https://api.chksz.com/api/163_search');
    expect(r304.status).toBe(304);
    expect(r304.body).toBeNull();
  });

  it('matches concurrent out-of-order responses by reqId', async () => {
    const { calls, mockWin } = createNativeHttpStub();

    const p1 = nativeFetch('https://api.chksz.com/api/163_search?q=first');
    const p2 = nativeFetch('https://api.chksz.com/api/163_search?q=second');
    expect(calls.length).toBe(2);

    // Resolve second call before first call
    mockWin.__cplayerNativeHttp?.onResolve(
      calls[1].reqId,
      JSON.stringify({ status: 200, headers: {}, body: 'second-body' }),
    );
    mockWin.__cplayerNativeHttp?.onResolve(
      calls[0].reqId,
      JSON.stringify({ status: 200, headers: {}, body: 'first-body' }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(await r1.text()).toBe('first-body');
    expect(await r2.text()).toBe('second-body');
  });

  it('propagates native onReject errors', async () => {
    createNativeHttpStub((call, win) => {
      queueMicrotask(() => {
        win.__cplayerNativeHttp?.onReject(call.reqId, '已拦截非预期的重定向响应');
      });
    });

    await expect(
      nativeFetch('https://sync.chksz.top/api/v1/player/token', { redirect: 'error' }),
    ).rejects.toThrow('已拦截非预期的重定向响应');
  });

  it('handles pre-aborted and mid-flight AbortSignal and ignores late callbacks', async () => {
    const { calls, abortedIds, mockWin } = createNativeHttpStub();

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      nativeFetch('https://api.chksz.com/api/163_search', { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.length).toBe(0);

    const controller = new AbortController();
    const pending = nativeFetch('https://api.chksz.com/api/163_search', {
      signal: controller.signal,
    });
    expect(calls.length).toBe(1);
    const reqId = calls[0].reqId;

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortedIds).toEqual([reqId]);

    // Late resolve/reject after abort must be a safe no-op
    expect(() => {
      mockWin.__cplayerNativeHttp?.onResolve(
        reqId,
        JSON.stringify({ status: 200, headers: {}, body: 'late' }),
      );
      mockWin.__cplayerNativeHttp?.onReject(reqId, 'late error');
    }).not.toThrow();
  });

  it('falls back to global fetch when neither CPlayerNativeHttp nor __TAURI_INTERNALS__ exists', async () => {
    installMockWindow({});
    const fetchSpy = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('browser-ok', { status: 200 }));
    globalThis.fetch = fetchSpy;

    const res = await nativeFetch('https://api.chksz.com/api/163_search', { method: 'GET' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await res.text()).toBe('browser-ok');
  });
});

describe('QQ short link extraction, redirect allowlist security, and playlist expansion', () => {
  it('extractQqShortLink extracts and upgrades c6.y.qq.com short links while keeping qqPlaylistId strict', () => {
    expect(extractQqShortLink('分享歌单 http://c6.y.qq.com/base/fcgi-bin/u?__=abc123！')).toBe(
      'https://c6.y.qq.com/base/fcgi-bin/u?__=abc123',
    );
    expect(extractQqShortLink('https://c6.y.qq.com/base/fcgi-bin/u?__=xyz')).toBe(
      'https://c6.y.qq.com/base/fcgi-bin/u?__=xyz',
    );
    expect(extractQqShortLink('https://c6.y.qq.com.evil.invalid/base/fcgi-bin/u?__=abc')).toBeNull();
    expect(extractQqShortLink('https://evil.example.com/u?__=abc')).toBeNull();
    expect(qqPlaylistId('https://c6.y.qq.com/base/fcgi-bin/u?__=abc')).toBeNull();
  });

  it('resolveShortLinkRedirect enforces strict host allowlist and upgrades http to https', async () => {
    const redirectCalls: { reqId: string; url: string }[] = [];
    const mockWin: MockWindow = {};
    mockWin.CPlayerNativeHttp = {
      isAvailable: () => true,
      request: vi.fn(),
      abort: vi.fn(),
      resolveRedirect: (reqId, url) => {
        redirectCalls.push({ reqId, url });
        queueMicrotask(() => {
          mockWin.__cplayerNativeHttp?.onResolve(
            reqId,
            JSON.stringify({
              status: 200,
              headers: {},
              body: 'https://i.y.qq.com/n2/m/share/details/taoge.html?id=987654321',
            }),
          );
        });
      },
    };
    installMockWindow(mockWin);

    // Arbitrary or spoofed hosts MUST be rejected without hitting native bridge
    expect(await resolveShortLinkRedirect('https://evil.example.com/redirect')).toBeNull();
    expect(await resolveShortLinkRedirect('https://c6.y.qq.com.evil.com/u')).toBeNull();
    expect(await resolveShortLinkRedirect('https://user:pass@c6.y.qq.com/u')).toBeNull();
    expect(await resolveShortLinkRedirect('https://c6.y.qq.com:8443/u')).toBeNull();
    expect(await resolveShortLinkRedirect('javascript:alert(1)')).toBeNull();
    expect(redirectCalls).toHaveLength(0);

    // Allowlisted host upgrades http -> https and resolves final URL
    const resolved = await resolveShortLinkRedirect('http://c6.y.qq.com/base/fcgi-bin/u?__=abc');
    expect(redirectCalls).toHaveLength(1);
    expect(redirectCalls[0].url).toBe('https://c6.y.qq.com/base/fcgi-bin/u?__=abc');
    expect(resolved).toBe('https://i.y.qq.com/n2/m/share/details/taoge.html?id=987654321');
  });

  it('fetchQQPlaylist auto-expands c6.y.qq.com short link and reports clear error when expansion fails', async () => {
    const storage = createStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });

    const mockWin: MockWindow = { localStorage: storage };
    mockWin.CPlayerNativeHttp = {
      isAvailable: () => true,
      request: vi.fn(),
      abort: vi.fn(),
      resolveRedirect: (reqId) => {
        queueMicrotask(() => {
          mockWin.__cplayerNativeHttp?.onResolve(
            reqId,
            JSON.stringify({
              status: 200,
              headers: {},
              body: 'https://y.qq.com/n/ryqq/playlist/556677',
            }),
          );
        });
      },
    };
    installMockWindow(mockWin);

    const svc = new MusicService();
    const fetchSpy = vi.spyOn(svc.auth, 'fetch').mockResolvedValueOnce(
      Response.json({
        data: {
          id: 556677,
          name: '短链歌单',
          tracks: [{ mid: 'm1', name: 'Song 1', singer: 'Singer 1', cover: 'https://example.invalid/1.jpg' }],
          pagination: { offset: 0, hasMore: false, nextOffset: null },
        },
      }),
    );

    const result = await svc.fetchQQPlaylist(
      '分享歌单 https://c6.y.qq.com/base/fcgi-bin/u?__=short1',
      new AbortController().signal,
    );
    expect(result.id).toBe('556677');
    expect(result.name).toBe('短链歌单');
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0].id).toBe('qq:m1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Plain browser without native redirect resolver throws clear user-facing error
    installMockWindow({ localStorage: storage });
    await expect(
      svc.fetchQQPlaylist('https://c6.y.qq.com/base/fcgi-bin/u?__=short2', new AbortController().signal),
    ).rejects.toThrow('QQ 音乐短链接展开失败，请稍后重试或用浏览器打开后复制完整链接');
  });

  it('preserves real format and fileSize metadata from WY, QQ, and KG responses without guessing sampleRate/bitDepth', async () => {
    const storage = createStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    installMockWindow({ localStorage: storage });

    const svc = new MusicService();
    vi.spyOn(svc.auth, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          code: 200,
          data: {
            id: 101,
            url: 'http://cdn.example.com/song.flac?auth=1',
            name: 'WY Song',
            artist: 'WY Artist',
            level: 'lossless',
            br: 999000,
            size: 32500123,
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          mid: 'qq1',
          url: 'https://cdn.example.com/F000qq1.flac',
          name: 'QQ Song',
          singer: 'QQ Artist',
          lrc: '[00:00]hi',
          bitrate: 'flac',
          format: 'flac',
          size: 28000000,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          code: 200,
          data: {
            streamUrl: 'https://cdn.example.com/kg1.mp3',
            songName: 'KG Song',
            singerName: 'KG Artist',
            extName: 'mp3',
            bitRate: 320000,
            fileSize: 9800000,
          },
        }),
      );

    const wy = await svc.getSong(101);
    expect(wy.format).toBe('FLAC');
    expect(wy.fileSize).toBe(32500123);

    const qq = await svc.getSong('qq:qq1');
    expect(qq.format).toBe('FLAC');
    expect(qq.fileSize).toBe(28000000);

    const kg = await svc.getSong('kg:kg1');
    expect(kg.format).toBe('MP3');
    expect(kg.fileSize).toBe(9800000);
  });
});
