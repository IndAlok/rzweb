import '../compat';
import { endWhenAsked } from './endWorker';
import { answerJob, type Job } from './fileImport';

endWhenAsked();

self.onmessage = ({ data }: MessageEvent<Job>) => {
  void answerJob(data, (message) => self.postMessage(message));
};
