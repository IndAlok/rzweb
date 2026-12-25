import { ask, facts, keyForm, part, say, sizeText } from './kit.js';

// the page behind an upload link: one file, once.
interface Facts {
  known: boolean;
  name?: string;
  limit: number;
}

const { known, name, limit } = facts<Facts>();
const here = location.pathname.replace(/\/$/, '');
const field = part<HTMLInputElement>('file');
const bar = part<HTMLProgressElement>('bar');
const stop = part<HTMLButtonElement>('stop');

function begin() {
  part('who').hidden = true;
  part('send').hidden = false;
}

function send(file: File) {
  if (!file.size) return say('This file is empty.', true);
  if (file.size > limit) return say(`${file.name} has ${sizeText(file.size)}. This server takes up to ${sizeText(limit)}.`, true);
  // fetch cannot tell how much of a body has left.
  const request = new XMLHttpRequest();
  request.open('PUT', `${here}/${encodeURIComponent(name || file.name)}`);
  // a screen reader reads each new line, so it gets the quarters only.
  let quarter = 0;
  request.upload.onprogress = ({ loaded, total }) => {
    bar.value = loaded / total;
    part('sent').textContent = `${sizeText(loaded)} of ${sizeText(total)}`;
    const now = Math.floor(loaded / total * 4);
    if (now <= quarter || now > 3) return;
    quarter = now;
    say(`${quarter * 25} % sent.`);
  };
  const failed = (text: string) => {
    part('running').hidden = true;
    part('choose').hidden = false;
    field.value = '';
    field.focus();
    say(text, true);
  };
  request.onerror = () => failed('The connection broke. Try again, the link still works.');
  request.onabort = () => failed('Stopped. Nothing was kept.');
  request.onload = () => {
    let answer: { name?: string; size?: number; message?: string } = {};
    try {
      answer = JSON.parse(request.responseText);
    } catch {
      // the status says enough.
    }
    if (request.status !== 201) return failed(answer.message || `The server answered with the error ${request.status}.`);
    part('running').hidden = true;
    say(`${answer.name} is there, ${sizeText(answer.size ?? file.size)}. Go back to your app, you can close this page.`);
  };
  stop.onclick = () => request.abort();
  part('choose').hidden = true;
  part('running').hidden = false;
  stop.focus();
  bar.value = 0;
  part('sent').textContent = '';
  say(`Sending ${file.name}, ${sizeText(file.size)}.`);
  request.send(file);
}

keyForm(async key => {
  await ask(here, { method: 'POST', key });
  say('');
  begin();
  field.focus();
});
if (known) begin();

field.onchange = () => { if (field.files && field.files[0]) send(field.files[0]); };
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => {
  event.preventDefault();
  const file = event.dataTransfer && event.dataTransfer.files[0];
  if (file && !part('send').hidden && !part('choose').hidden) send(file);
});
