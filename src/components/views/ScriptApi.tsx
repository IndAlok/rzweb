import { apiNames, scriptApi } from '@/lib/rizin/scriptApi';

export function ScriptApi() {
  return (
    // as wide as the pane. a table that needs more moves sideways.
    <div tabIndex={0} role="region" aria-label="Script API" className="w-0 min-w-full space-y-2 overflow-x-auto px-3 py-2 focus-visible:-outline-offset-2">
      <p className="max-w-prose">
        A script whose name ends in .js has the object rz. An address is a number, a BigInt, text like 0x401000, or the name of a
        function or flag. A script can wait for up to 60 seconds. What it changed before an error stays, and Undo script changes takes it back.
      </p>
      <p className="max-w-prose">
        With the comment lines @extension, @version, @api and @kind at its start it is an extension. That runs apart from the page, has no commands,
        and gets only the access that it names after @access. Its calls return promises.
      </p>
      <table className="w-full text-left text-xs" aria-label="Calls of rz">
        <thead className="text-ink-2">
          <tr>{['Call', 'Access', 'Returns', 'Example'].map(title => <th key={title} scope="col" className="py-1 pr-3 font-normal">{title}</th>)}</tr>
        </thead>
        <tbody>
          {apiNames.map(name => (
            <tr key={name} className="border-t border-rule align-top">
              <td translate="no" className="py-1 pr-3 font-mono">{scriptApi[name].call}</td>
              <td className="py-1 pr-3">{scriptApi[name].access}</td>
              <td className="min-w-40 py-1 pr-3">{scriptApi[name].gives}</td>
              <td translate="no" className="min-w-32 py-1 font-mono text-ink-2 [overflow-wrap:anywhere]">{scriptApi[name].example}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
