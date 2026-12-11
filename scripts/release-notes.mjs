// Prints the GitHub release body for a tag, for example: node scripts/release-notes.mjs v0.1.6
//
// The changes for the release live in .github/release-notes.md. Update that file
// before tagging. This script adds the version to the first line and to the
// installer name in the Unblock-File command, and appends the install notes that
// every release shares.
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function releaseNotes(tag, changes) {
  const match = /^v?(\d+\.\d+\.\d+)$/.exec(String(tag || '').trim());
  if (!match) throw new Error('Expected a release tag such as v0.1.6, got "' + tag + '".');
  const version = match[1];
  const summary = String(changes || '').trim();
  if (!summary) throw new Error('.github/release-notes.md is empty.');
  return [
    'SnapPart 3D ' + version + '. ' + summary,
    'Version 0.1.1 imported files as blocks and failed to export a hollow plate. Version 0.1.0 opened a blank window.',
    'The build plate starts empty. Import reads binary and ASCII STL, 3MF (including several objects, components, transforms, and units), and OBJ. Export writes millimeter Z-up STL and a 3MF package that includes holes, pockets, shells, and edge breaks in the mesh.',
    'The AI panel defaults to local Ollama and can also use another Ollama server, OpenAI, Gemini, OpenRouter, Groq, LM Studio, a custom OpenAI-compatible endpoint, or Anthropic. Keys stay on this computer.',
    'These installers are not code-signed.',
    'Windows SmartScreen: if you see More info, choose Run anyway. If the only choice is Don\'t run, unblock the download and open it again:',
    '`Unblock-File "$env:USERPROFILE\\Downloads\\SnapPart.3D_' + version + '_x64-setup.exe"`',
    'Or open Properties and tick Unblock. That clears the Mark of the Web. It does not override Smart App Control. When Smart App Control is On, an unsigned installer can be blocked with no Run anyway button. Turning Smart App Control off is a one-way change unless the PC is still in evaluation mode.',
    'macOS: right-click the app and choose Open, or run `xattr -dr com.apple.quarantine "/Applications/SnapPart 3D.app"`.',
  ].join('\n\n') + '\n';
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  try {
    const changes = readFileSync(path.join(root, '.github/release-notes.md'), 'utf8');
    process.stdout.write(releaseNotes(process.argv[2], changes));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
