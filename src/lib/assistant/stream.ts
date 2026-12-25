// server-sent events: gives the data of each event.
export function eventReader(take: (data: string) => void): (bytes: Uint8Array) => void {
  const decoder = new TextDecoder();
  let rest = '', data: string[] = [], returned = false;
  return bytes => {
    let text = decoder.decode(bytes, { stream: true });
    if (!text) return;
    // the end of a line can be cut between \r and \n.
    if (returned && text[0] === '\n') text = text.slice(1);
    returned = text.endsWith('\r');
    const lines = (rest + text).split(/\r\n|\r|\n/);
    rest = lines.pop()!;
    for (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
      else if (!line && data.length) {
        const whole = data.join('\n');
        data = [];
        take(whole);
      }
    }
  };
}
