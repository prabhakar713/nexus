import fs from 'node:fs';
import url from 'node:url';

export function checkReadable(targetPath: string): void {
  // @ts-expect-error DEP0176 legacy fs.R_OK fixture
  fs.accessSync(targetPath, fs.R_OK);
}

export function parseEndpoint(raw: string): string | null {
  return url.parse(raw).hostname;
}
