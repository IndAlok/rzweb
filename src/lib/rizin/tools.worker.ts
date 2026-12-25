import '../compat';
// a script that the worker of a tab loads when the first tool is asked for.
import { startTabTools } from './tabTools';

Object.assign(self, { startTabTools });
