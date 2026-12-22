import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createVoiceCredentialServer } from './server.mjs';

const openAiKey = 'mock-project-key';
const accessToken = 'mock-service-token';
const authorization = { Authorization: `Bearer ${accessToken}` };

async function listen(t, fetchUpstream, route = '/v1/realtime/client-secret') {
  const server = createVoiceCredentialServer({ openAiKey, accessToken, fetchUpstream });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}${route}`;
}

test('rejects unauthorized, nonempty and unrelated requests before calling OpenAI', async (t) => {
  let calls = 0;
  const url = await listen(t, () => { calls += 1; });

  const noAuth = await fetch(url, { method: 'POST' });
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await noAuth.json(), { error: 'unauthorized' });

  const wrongAuth = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${openAiKey}` },
  });
  assert.equal(wrongAuth.status, 401);
  assert.deepEqual(await wrongAuth.json(), { error: 'unauthorized' });

  const requestWithBody = await fetch(url, { method: 'POST', headers: authorization, body: '{}' });
  assert.equal(requestWithBody.status, 400);
  assert.deepEqual(await requestWithBody.json(), { error: 'expected_empty_body' });

  const wrongMethod = await fetch(url, { headers: authorization });
  assert.equal(wrongMethod.status, 405);
  assert.deepEqual(await wrongMethod.json(), { error: 'method_not_allowed' });

  const wrongPath = await fetch(`${url}?model=another-model`, { method: 'POST', headers: authorization });
  assert.equal(wrongPath.status, 404);
  assert.deepEqual(await wrongPath.json(), { error: 'not_found' });
  assert.equal(calls, 0);
});

test('mints a short-lived audio credential and returns only its value and expiration', async (t) => {
  const secret = { value: 'ek_mock', expires_at: Math.floor(Date.now() / 1_000) + 60 };
  const upstreamCalls = [];
  const url = await listen(t, (address, options) => {
    upstreamCalls.push({ address, options });
    return Response.json({ ...secret, session: { id: 'mock-private-session-id' } });
  });

  const result = await fetch(url, { method: 'POST', headers: authorization });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await result.json(), secret);

  assert.equal(upstreamCalls.length, 1);
  const { address, options } = upstreamCalls[0];
  assert.equal(address, 'https://api.openai.com/v1/realtime/client_secrets');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, `Bearer ${openAiKey}`);
  assert.deepEqual(JSON.parse(options.body), {
    expires_after: { anchor: 'created_at', seconds: 60 },
    session: { type: 'realtime', model: 'gpt-realtime-2.1-mini', output_modalities: ['audio'] },
  });
});

test('returns sanitized errors for redirects and malformed upstream credentials', async (t) => {
  const upstreamReplies = [
    new Response(openAiKey, { status: 302, headers: { Location: 'https://example.invalid' } }),
    Response.json({ value: openAiKey, expires_at: Math.floor(Date.now() / 1_000) + 60 }),
  ];
  const url = await listen(t, () => upstreamReplies.shift());

  const redirect = await fetch(url, { method: 'POST', headers: authorization });
  assert.equal(redirect.status, 502);
  assert.deepEqual(await redirect.json(), { error: 'upstream_unavailable' });

  const malformed = await fetch(url, { method: 'POST', headers: authorization });
  assert.equal(malformed.status, 502);
  assert.deepEqual(await malformed.json(), { error: 'invalid_upstream_response' });
});

const pronunciationRoute = '/v1/pronunciation/feedback';
const pronunciationHeaders = { ...authorization, 'Content-Type': 'application/json' };

function box(type, ...parts) {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(size, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, ...parts]);
}

function words(...values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => bytes.writeUInt32BE(value, index * 4));
  return bytes;
}

function testAudio({ sampleCount = 24, badOffset = false, handler = 'soun' } = {}) {
  // Android-style AAC-LC sample tables with dummy media bytes for mocked upstream tests.
  const header = box('ftyp', Buffer.from('mp42'), words(0), Buffer.from('isommp42'));
  const sampleSize = 16;
  const media = box('mdat', Buffer.alloc(sampleCount * sampleSize));
  const mediaTicks = sampleCount * 1024;
  const movieTicks = Math.round(mediaTicks / 44.1);
  const entry = Buffer.alloc(28);
  entry.writeUInt16BE(1, 6);
  entry.writeUInt16BE(2, 16);
  entry.writeUInt16BE(16, 18);
  entry.writeUInt32BE(44100 * 65536, 24);
  const decoder = Buffer.concat([Buffer.from([0x40, 0x15]), Buffer.alloc(11), Buffer.from([5, 2, 0x12, 0x10])]);
  const stream = Buffer.concat([Buffer.from([0, 0, 0, 4, decoder.length]), decoder, Buffer.from([6, 1, 2])]);
  const sampleTable = box('stbl',
    box('stsd', words(0, 1), box('mp4a', entry, box('esds', words(0), Buffer.from([3, stream.length]), stream))),
    box('stts', words(0, 1, sampleCount, 1024)),
    box('stsz', words(0, sampleSize, sampleCount)),
    box('stsc', words(0, 1, 1, sampleCount, 1)),
    box('stco', words(0, 1, badOffset ? 0 : header.length + 8)),
  );
  const audioInfo = box('minf', box('dinf', box('dref', words(0, 1), box('url ', words(1)))), sampleTable);
  const track = box('trak', box('tkhd', words(7, 0, 0, 1, 0, movieTicks)), box('mdia',
    box('mdhd', words(0, 0, 0, 44100, mediaTicks)),
    box('hdlr', words(0, 0), Buffer.from(handler)),
    audioInfo,
  ));
  return Buffer.concat([header, media, box('moov', box('mvhd', words(0, 0, 0, 1000, movieTicks)), track)]).toString('base64');
}

function pronunciationRequest(overrides = {}) {
  return JSON.stringify({ referenceText: '晴天适合练习发音。', mimeType: 'audio/mp4', audioBase64: testAudio(), ...overrides });
}

function pronunciationReply(content) {
  return Response.json({
    id: 'mock-response-id',
    status: 'completed',
    output: [
      { type: 'reasoning', summary: [] },
      { type: 'message', role: 'assistant', status: 'completed', content: [content] },
    ],
  });
}

test('pronunciation sends only a short inline recording and source to the fixed stateless OpenAI response', async (t) => {
  const upstreamCalls = [];
  const url = await listen(t, (address, options) => {
    upstreamCalls.push({ address, options });
    return pronunciationReply({ type: 'output_text', text: '{"kind":"suggestion","word":"发音","focus":"tone"}' });
  }, pronunciationRoute);
  const result = await fetch(url, { method: 'POST', headers: pronunciationHeaders, body: pronunciationRequest() });

  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await result.json(), { kind: 'suggestion', word: '发音', feedback: '先慢读这个字，留意声调的起落，再跟示范读一次。' });
  assert.equal(upstreamCalls.length, 1);
  const { address, options } = upstreamCalls[0];
  assert.equal(address, 'https://api.openai.com/v1/responses');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, `Bearer ${openAiKey}`);
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  const body = JSON.parse(options.body);
  assert.equal(body.model, 'gpt-6.3-astra');
  assert.equal(body.store, false);
  assert.equal(body.text.format.strict, true);
  assert.equal(body.tools, undefined);
  assert.equal(body.previous_response_id, undefined);
  assert.deepEqual(body.input, [{ role: 'user', content: [
    { type: 'input_text', text: '{"referenceText":"晴天适合练习发音。"}' },
    { type: 'input_audio', audio_url: `data:audio/mp4;base64,${testAudio()}` },
  ] }]);
});

test('pronunciation rejects unauthorized, oversized, long, and invalid recordings before upstream', async (t) => {
  let calls = 0;
  const url = await listen(t, () => { calls += 1; }, pronunciationRoute);
  const rejected = [
    [{ 'Content-Type': 'application/json' }, pronunciationRequest(), 401],
    [authorization, pronunciationRequest(), 415],
    [pronunciationHeaders, pronunciationRequest({ referenceText: '晴'.repeat(161) }), 400],
    [pronunciationHeaders, pronunciationRequest({ audioBase64: 'A'.repeat(530000) }), 413],
    [pronunciationHeaders, pronunciationRequest({ mimeType: 'audio/wav' }), 400],
    [pronunciationHeaders, pronunciationRequest({ audioBase64: ` ${testAudio()}` }), 400],
    [pronunciationHeaders, pronunciationRequest({ audioBase64: testAudio({ sampleCount: 700 }) }), 400],
    [pronunciationHeaders, pronunciationRequest({ audioBase64: testAudio({ badOffset: true }) }), 400],
    [pronunciationHeaders, pronunciationRequest({ audioBase64: testAudio({ handler: 'vide' }) }), 400],
    [pronunciationHeaders, pronunciationRequest({ model: 'client-overrides-model' }), 400],
  ];
  for (const [headers, body, expected] of rejected) {
    const result = await fetch(url, { method: 'POST', headers, body });
    assert.equal(result.status, expected);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.ok(Object.hasOwn(await result.json(), 'error'));
  }
  assert.equal(calls, 0);
});

test('pronunciation redacts invalid model output and turns refusal into a fixed uncertain result', async (t) => {
  const invalidReplies = [
    pronunciationReply({ type: 'output_text', text: '{"kind":"suggestion","word":"mock-private","focus":"tone"}' }),
    pronunciationReply({ type: 'output_text', text: '{"kind":"clear","word":null,"focus":"none","score":90}' }),
    pronunciationReply({ type: 'output_text', text: '{"kind":"suggestion","word":"发音","focus":"constructor"}' }),
    new Response('private'.repeat(12_000)),
  ];
  for (const upstreamReply of invalidReplies) {
    const url = await listen(t, () => upstreamReply, pronunciationRoute);
    const result = await fetch(url, { method: 'POST', headers: pronunciationHeaders, body: pronunciationRequest() });
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { error: 'pronunciation_unavailable' });
  }
  const url = await listen(t, () => pronunciationReply({ type: 'refusal', refusal: 'mock-private-reason' }), pronunciationRoute);
  const result = await fetch(url, { method: 'POST', headers: pronunciationHeaders, body: pronunciationRequest() });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { kind: 'uncertain', feedback: '这次没能确认发音，可以重录一小段再试。' });
});

test('only valid pronunciation analyses consume the broker rate limit', async (t) => {
  let analyses = 0;
  const url = await listen(t, (address) => {
    if (address.endsWith('/v1/responses')) {
      analyses += 1;
      return pronunciationReply({ type: 'output_text', text: '{"kind":"clear","word":null,"focus":"none"}' });
    }
    return Response.json({ value: 'ek_mock', expires_at: Math.floor(Date.now() / 1000) + 60 });
  }, pronunciationRoute);

  for (let index = 0; index < 4; index += 1) {
    const invalid = await fetch(url, {
      method: 'POST', headers: pronunciationHeaders, body: pronunciationRequest({ audioBase64: 'invalid' }),
    });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'invalid_pronunciation_input' });
  }
  assert.equal(analyses, 0);

  const replies = await Promise.all(Array.from({ length: 4 }, () => fetch(url, {
    method: 'POST', headers: pronunciationHeaders, body: pronunciationRequest(),
  })));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 200, 200, 429]);
  for (const reply of replies) {
    const body = await reply.json();
    if (reply.status === 429) {
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      assert.match(reply.headers.get('retry-after'), /^(?:[1-9]|10)$/);
      assert.deepEqual(body, { error: 'pronunciation_rate_limit' });
    } else {
      assert.equal(body.kind, 'clear');
    }
  }
  assert.equal(analyses, 3);

  const realtime = await fetch(new URL('/v1/realtime/client-secret', url), { method: 'POST', headers: authorization });
  assert.equal(realtime.status, 200);
  assert.equal((await realtime.json()).value, 'ek_mock');
});
