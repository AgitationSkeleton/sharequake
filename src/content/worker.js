// The content loader's heavy lifting, off the page's thread so the menus keep running while a
// game is put together: the shareware's pak out of id's archive (zip, then an LHA self-extractor)
// and the shareware look's overlay pak. The page sends the addresses of the modules to use
// (versioned in the published site: a worker does not get the page's import map).

let mods = null;
onmessage = async ({ data }) => {
  const { id, op, buf, urls } = data;
  try {
    if (!mods) {
      const [zip, lha, pak] = await Promise.all([import(urls.zip), import(urls.lha), import(urls.pak)]);
      mods = { zip, lha, pak };
    }
    let out;
    if (op === 'sharewarePak') {
      const e = mods.zip.zipEntries(buf).get('resource.1');
      if (!e) throw new Error('resource.1 not in the shareware archive');
      const res = await mods.zip.zipRead(buf, e);
      const u = mods.lha.lhaRead(res, mods.lha.lhaEntries(res).get('id1/pak0.pak'));
      out = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
    } else if (op === 'overlay') {
      out = mods.pak.overlayPak(buf);
    } else throw new Error(`no such job: ${op}`);
    postMessage({ id, buf: out }, [out]);
  } catch (e) {
    postMessage({ id, error: String(e && e.message || e) });
  }
};
