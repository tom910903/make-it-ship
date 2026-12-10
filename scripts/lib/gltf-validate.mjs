// G39 (run 20261207-1645-6974): `node gltf-validate.mjs <file> <max>`, the child process in which mis 3d inspect runs the vendored Khronos
// glTF-Validator (vendor/gltf-validator, 2.0.0-dev.3.10). Only this process loads it: it assigns methods to Function.prototype. It reads
// <file>, and a .gltf's external files by model3d.mjs's uriFile, the rule the structural check reads them by (a relative path only; another
// scheme or an absolute path is never opened, and its rejected read is the validator's IO_ERROR). It prints one JSON object: the counts of
// every issue and at most <max> messages, errors first, each { code, severity (0 Error, 1 Warning, 2 Information, 3 Hint), pointer }.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { uriFile } from './model3d.mjs';

const [file, max] = process.argv.slice(2), POINTER = 1000; // a pointer holds the file's own property names, so its length is cut
try {
  const { validateBytes } = createRequire(import.meta.url)('../../vendor/gltf-validator/gltf_validator.dart.js');
  // no maxIssues: the validator stops at that many issues, and an Error found after them goes uncounted (checked on 2.0.0-dev.3.10)
  const { issues } = await validateBytes(readFileSync(file), {
    format: /\.glb$/i.test(file) ? 'glb' : 'gltf', // the extension decides, as for the structural check
    // async: a throw would reject the whole validation, while a rejected promise is the validator's IO_ERROR for that file. A copy: a
    // small Buffer lies at an offset in Node's shared pool, which the validator ignores in this result (it read other bytes)
    externalResourceFunction: async (uri) => {
      const at = uriFile(file, uri);
      if (!at.file) throw new Error(at.notRead ? 'not read: another scheme or an absolute path' : at.bad ? 'a % in its uri is not followed by two hex digits' : `not found (${at.abs})`);
      return new Uint8Array(readFileSync(at.abs));
    },
  });
  const messages = issues.messages.sort((a, b) => a.severity - b.severity).slice(0, Number(max))
    .map(({ code, severity, pointer }) => ({ code, severity, pointer: pointer?.length > POINTER ? `${pointer.slice(0, POINTER)}…` : pointer }));
  process.stdout.write(JSON.stringify({ errors: issues.numErrors, warnings: issues.numWarnings, infos: issues.numInfos, hints: issues.numHints,
    truncated: messages.length < issues.messages.length, messages }));
} catch (e) {
  process.stderr.write(`${e?.message ?? e}\n`); // the validator rejects with a string
  process.exitCode = 1;
}
