type Picker = (options: { multiple: boolean }) => Promise<Pick<FileSystemFileHandle, 'getFile'>[]>;

// chrome on android asks for camera and microphone before a file input. showOpenFilePicker does not.
export function watchFileFields() {
  let usual = false;
  document.addEventListener('click', event => {
    const input = event.target;
    const pick = (window as { showOpenFilePicker?: Picker }).showOpenFilePicker;
    if (usual || !pick || self !== top || !/Android/.test(navigator.userAgent)) return;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || input.webkitdirectory) return;
    event.preventDefault();
    pick.call(window, { multiple: input.multiple }).then(handles => Promise.all(handles.map(handle => handle.getFile()))).then(files => {
      const chosen = new DataTransfer();
      files.forEach(file => chosen.items.add(file));
      input.files = chosen.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, (error: DOMException) => {
      if (error.name === 'AbortError') return;
      usual = true;
      input.click();
      usual = false;
    });
  });
}
