import '../compat';
import { answerJob, type Job } from './fileImport';

self.onmessage = ({ data }: MessageEvent<Job>) => {
  void answerJob(data, (message) => self.postMessage(message));
};
