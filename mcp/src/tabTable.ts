import { describeTool } from './toolCall.js';
import { createTools, type ToolOptions, type Wording } from './tools.js';

// these need the files of a computer or other projects. the page has its own ways for them.
export const leftOut = ['runtime_inventory', 'context_list', 'context_create', 'context_import', 'context_fork', 'context_start_again', 'context_close',
  'context_delete', 'context_export_bundle', 'storage_report', 'list_members', 'propose_targets', 'compare_contexts', 'export_table', 'export_report',
  'attach_file', 'find_debug_file', 'link_library'];

export const tabWording: Wording = {
  about: 'These tools work on the program that is open in this tab.',
  source: 'a file', target: 'a file', right: name => name, grant: () => 'Allow it in this tab.',
};

export function tabTable(options: Omit<ToolOptions, 'transport' | 'wording' | 'rights'>) {
  const table = createTools({ ...options, rights: { write: true, raw: true }, transport: 'tab', wording: tabWording });
  for (const name of leftOut) table.delete(name);
  return table;
}

// what a tab will offer, for a server that has none yet. nothing here is ever run.
export const tabList = () => [...tabTable({ platform: {} } as ToolOptions)].map(([name, tool]) => describeTool(name, tool));
