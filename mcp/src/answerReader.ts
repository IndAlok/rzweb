const reading = new Set<Response>();

// firefox 78 collects an answer that nobody holds while its content is read, and the next read never ends.
export function readerOf(response: Response) {
  const reader = response.body?.getReader();
  if (reader) {
    reading.add(response);
    const over = () => reading.delete(response);
    reader.closed.then(over, over);
  }
  return reader;
}
