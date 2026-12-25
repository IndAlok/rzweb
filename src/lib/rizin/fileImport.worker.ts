import '../compat';
import { runJob, type Job } from './fileImport';

self.onmessage = ({ data }: MessageEvent<Job>) => {
  runJob(data, (done) => self.postMessage({ done })).then((answer) => self.postMessage({ answer }), (error) => self.postMessage({ error }));
};
