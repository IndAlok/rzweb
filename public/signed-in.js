// openrouter sends a person back to this page. the code goes to the tab that asked, src/lib/assistant/signIn.ts turns it into a key.
(function () {
  var query = new URLSearchParams(location.search);
  var state = query.get('state');
  // neither the history nor a copied address keeps the code.
  history.replaceState(null, '', location.pathname);
  var channel = new BroadcastChannel('rzweb-sign-in');
  var sent = 0;
  function say(text) {
    document.getElementById('status').textContent = text;
  }
  function send() {
    channel.postMessage({ code: query.get('code'), state: state });
    // a tab in the background can be asleep.
    if (++sent === 4) say('RzWeb did not answer yet. Go back to its tab and open Settings, Assistant. If nothing happens there, sign in again.');
  }
  var timer = setInterval(send, 1000);
  channel.onmessage = function (event) {
    if (!('taken' in event.data) || event.data.taken !== state) return;
    clearInterval(timer);
    say('RzWeb has the answer of OpenRouter. You can close this tab.');
  };
  send();
}());
