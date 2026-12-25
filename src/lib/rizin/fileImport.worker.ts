import '../compat';
import { readIn } from './fileImport';

self.onmessage = ({ data: { file, id } }: MessageEvent<{ file: File; id: string }>) => {
  readIn(file, id, (done) => self.postMessage({ done })).then((stored) => self.postMessage({ stored }), (error) => self.postMessage({ error }));
};
