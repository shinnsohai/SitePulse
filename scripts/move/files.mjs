// Copies the private files: faces, certificates, photos and e-signs.

const AT_ONCE = 6;
const TRIES = 3;
const same = (a, b) => a.size === b.size && a.type === b.type && a.sum === b.sum;

/** What has to happen so that the new project has exactly the files of the old one. */
export function planFiles(oldFiles, newFiles) {
  return {
    copy: [...oldFiles].filter(([id, file]) => !newFiles.has(id) || !same(file, newFiles.get(id))).map(([, file]) => file),
    remove: [...newFiles].filter(([id]) => !oldFiles.has(id)).map(([, file]) => file),
  };
}

export function compareFiles(oldFiles, newFiles) {
  const { copy, remove } = planFiles(oldFiles, newFiles);
  const missing = copy.filter((f) => !newFiles.has(`${f.store}/${f.path}`)).length;
  return [
    missing > 0 && `${missing} files are missing in the new project`,
    copy.length > missing && `${copy.length - missing} files are not the same in the new project`,
    remove.length > 0 && `${remove.length} files are only in the new project`,
  ].filter(Boolean);
}

/** `oldStorage` and `newStorage` are the storage parts of two Supabase clients. Gives the number of files that failed. */
export async function copyFiles(oldStorage, newStorage, plan, { say = () => {}, wait = (ms) => new Promise((done) => setTimeout(done, ms)) } = {}) {
  const queue = [...plan.copy];
  let done = 0;
  let failed = 0;
  async function one(file) {
    const from = await oldStorage.from(file.store).download(file.path);
    if (from.error) throw from.error;
    const bytes = new Uint8Array(await from.data.arrayBuffer());
    if (String(bytes.length) !== file.size) throw new Error("The file did not arrive whole.");
    const to = await newStorage.from(file.store).upload(file.path, bytes, {
      contentType: file.type, upsert: true, cacheControl: /max-age=(\d+)/.exec(file.cache ?? "")?.[1] ?? "3600",
    });
    if (to.error) throw to.error;
  }
  async function worker() {
    for (let file = queue.shift(); file; file = queue.shift()) {
      for (let attempt = 1; ; attempt++) {
        try {
          await one(file);
          break;
        } catch (error) {
          if (attempt === TRIES) {
            failed++;
            say(`Could not copy a file in ${file.store}: ${error.message}`);
            break;
          }
          await wait(attempt * 1000);
        }
      }
      if (++done % 100 === 0) say(`${done} of ${plan.copy.length} files`);
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  for (const store of new Set(plan.remove.map((f) => f.store))) {
    const paths = plan.remove.filter((f) => f.store === store).map((f) => f.path);
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await newStorage.from(store).remove(paths.slice(i, i + 100));
      if (error) throw new Error(`Could not remove old test files in ${store}: ${error.message}`);
    }
  }
  return failed;
}
