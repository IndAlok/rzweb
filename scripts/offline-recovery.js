const base = new URL('./', document.currentScript.src);
const status = document.getElementById('status');
const releases = document.getElementById('releases');

async function request(id) {
  const worker = navigator.serviceWorker?.controller;
  if (!worker || worker.scriptURL !== new URL('offline.js', base).href) {
    throw new Error('No offline installation is active.');
  }
  const response = await fetch(base + '.rzweb/offline-status', {
    mode: 'same-origin',
    cache: 'no-store',
    ...(id && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The offline recovery request failed.');
  return data;
}

function show({ current, selected, available }) {
  status.textContent = available.length ? '' : 'No complete offline installations were found.';
  const rows = available.map(({ id, version }) => {
    const row = document.createElement('li');
    row.append(document.createTextNode(version + (id === current ? ' · latest installed' : ' · previous installation') + ' '));
    const button = document.createElement('button');
    button.textContent = id === selected ? 'Selected for next launch' : 'Use this installation';
    button.disabled = id === selected;
    button.onclick = async () => {
      button.disabled = true;
      try {
        show(await request(id));
        status.textContent = version + ' will open next time you launch RzWeb.';
        document.querySelector('a').focus();
      } catch (error) {
        button.disabled = false;
        status.textContent = error.message;
      }
    };
    row.append(button);
    return row;
  });
  releases.replaceChildren(...rows);
}

request().then(show, error => { status.textContent = error.message; });
