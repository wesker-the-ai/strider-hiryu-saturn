/* The patcher's worker: runs the core (stpatch.js and its parts) off the page's thread. Files are written by the page:
   each write waits for the page's acknowledgement, so memory stays small whatever the disk's speed. */
importScripts('stfm_tables.js', 'stfm.js', 'stsrc.js', 'stmus.js', 'stbank.js', 'stmovie.js', 'stcine.js', 'stpatch.js');
let pending = null;
onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === 'ack') { const p = pending; pending = null; if (p) p(); return; }
  if (m.type !== 'start') return;
  const file = m.file;
  const src = { size: file.size, read: async (o, n) => new Uint8Array(await file.slice(o, o + n).arrayBuffer()) };
  const ask = (msg, transfer) => new Promise((res) => { pending = res; postMessage(msg, transfer || []); });
  const sink = {
    open: async (name, size, crc) => {
      await ask({ type: 'open', name, size, crc });
      return { write: (u8) => { const c = u8.slice(); return ask({ type: 'write', data: c }, [c.buffer]); },
               close: () => ask({ type: 'close' }) };
    }
  };
  const inflateRaw = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  try {
    const extras = []; for (const f of m.extras || []) extras.push(new Uint8Array(await f.arrayBuffer()));
    const r = await StriderPatch.run(m.patch, src, extras, inflateRaw, sink, (t) => postMessage({ type: 'log', text: t }), (f, t) => postMessage({ type: 'progress', f, text: t }));
    postMessage({ type: 'done', files: [], folder: r.title });
  } catch (e) { postMessage({ type: 'error', text: e && e.message ? e.message : String(e) }); }
};
