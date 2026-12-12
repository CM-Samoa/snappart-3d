import fs from 'fs';
import vm from 'vm';

vm.runInThisContext(fs.readFileSync('public/vendor/snappart-ai.js', 'utf8'));
const AI = globalThis.SnapPartAI;
const preset = AI.presetById('ollama');
const base = { preset, baseUrl: 'http://localhost:11434', apiKey: '', model: 'gemma4:12b', prompt: 'make it 55mm wide', system: 'JSON only', desktop: true };

function assert(cond, message) { if (!cond) throw new Error(message); }

// A slow model: thinking first, then the answer, the lines cut in awkward places.
{
  const lines = [
    JSON.stringify({ message: { role: 'assistant', content: '', thinking: 'Let me work out the width' } }),
    JSON.stringify({ message: { role: 'assistant', content: '', thinking: ' of the part.' } }),
    JSON.stringify({ message: { role: 'assistant', content: '{"summary":"Width set' } }),
    JSON.stringify({ message: { role: 'assistant', content: ' to 55 mm","w":55}' } }),
    JSON.stringify({ message: { role: 'assistant', content: '' }, done: true }),
  ].join('\n') + '\n';
  const pieces = [];
  for (let i = 0; i < lines.length; i += 23) pieces.push(lines.slice(i, i + 23));
  const phases = [];
  let seen = null;
  const result = await AI.complete(Object.assign({}, base, {
    timeoutMs: 900000,
    onProgress: (p) => { if (phases[phases.length - 1] !== p.phase) phases.push(p.phase); },
    stream: async (url, o) => {
      seen = { url, body: JSON.parse(o.body), timeoutMs: o.timeoutMs };
      for (const piece of pieces) { await new Promise((r) => setTimeout(r, 1)); o.onChunk(piece); }
      return { ok: true, status: 200, text: '' };
    },
  }));
  assert(result.ok && result.ops.w === 55 && result.summary === 'Width set to 55 mm', 'streamed answer was not read: ' + JSON.stringify(result));
  assert(seen.body.stream === true, 'request did not ask for a stream');
  assert(seen.timeoutMs === 900000, 'timeout was not passed on: ' + seen.timeoutMs);
  assert(phases.join() === 'waiting,thinking,writing', 'progress phases were ' + phases.join());
}

// No stream function: a single JSON reply still works (browser mocks, older transports).
{
  const reply = JSON.stringify({ done: true, message: { content: JSON.stringify({ summary: 'ok', w: 40 }) } });
  const result = await AI.complete(Object.assign({}, base, { http: async () => ({ ok: true, status: 200, text: reply }) }));
  assert(result.ok && result.ops.w === 40, 'plain reply was not read');
}

// A refused connection says it could not reach Ollama. A timeout does not say that.
{
  const refused = await AI.complete(Object.assign({}, base, { stream: async () => ({ ok: false, status: 0, text: '', error: 'tcp connect error: Connection refused', kind: 'refused' }) }));
  assert(!refused.ok && /Couldn't reach Ollama \(local\) at http:\/\/localhost:11434/.test(refused.message), 'refused message: ' + refused.message);
  const slow = await AI.complete(Object.assign({}, base, { timeoutMs: 300000, stream: async () => ({ ok: false, status: 0, text: '', error: 'operation timed out', kind: 'timeout' }) }));
  assert(!slow.ok && !/Couldn't reach/.test(slow.message) && /did not finish answering within 300 seconds/.test(slow.message) && /Raise the timeout/.test(slow.message), 'timeout message: ' + slow.message);
  const old = await AI.complete(Object.assign({}, base, { http: async () => ({ ok: false, status: 0, text: '', error: 'error sending request: operation timed out' }) }));
  assert(!/Couldn't reach/.test(old.message), 'old-style timeout still says unreachable: ' + old.message);
}

// Model missing, model error in the stream, and a model that only reasoned.
{
  const missing = await AI.complete(Object.assign({}, base, { stream: async () => ({ ok: false, status: 404, text: '{"error":"model not found"}' }) }));
  assert(/could not find that URL or model/.test(missing.message), 'missing model: ' + missing.message);
  const inStream = await AI.complete(Object.assign({}, base, { stream: async (u, o) => { o.onChunk('{"error":"model requires more system memory"}\n'); return { ok: true, status: 200, text: '' }; } }));
  assert(/more system memory/.test(inStream.message), 'stream error: ' + inStream.message);
  const thinkOnly = await AI.complete(Object.assign({}, base, { stream: async (u, o) => { o.onChunk('{"message":{"thinking":"hmm"}}\n{"done":true}\n'); return { ok: true, status: 200, text: '' }; } }));
  assert(/only produced reasoning/.test(thinkOnly.message), 'thinking only: ' + thinkOnly.message);
}

console.log('ai checks passed');
