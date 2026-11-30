import { access, copyFile, cp, mkdir } from 'node:fs/promises';

for (const file of ['index.html', 'styles.css', 'src/app.js', 'src/parser.js', 'src/data.js', 'src/repository.js', 'src/voice.js']) await access(file);
await mkdir('dist/src', { recursive: true });
await Promise.all([
  copyFile('index.html', 'dist/index.html'),
  copyFile('styles.css', 'dist/styles.css'),
  cp('src', 'dist/src', { recursive: true, force: true })
]);
for (const file of ['dist/index.html', 'dist/styles.css', 'dist/src/app.js', 'dist/src/parser.js', 'dist/src/data.js', 'dist/src/repository.js', 'dist/src/voice.js']) await access(file);
console.log('Production build ready in dist/ (static app; no dependencies required).');
