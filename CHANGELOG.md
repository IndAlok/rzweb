# Changes

## 1.0.0

### New

- A new interface with menus, a function list, a map of the file, an inspector and a second pane.
- Ghidra, jsdec and RetDec are built in, along with YARA, Keystone, GoReSym, register files for microcontrollers and four more processors. You can load [your own plugins](docs/scripts.md#your-own-plugins).
- A project library with search, history and undo. Compare two programs or two versions of a project.
- Edit functions, variables, types and bytes. Run a piece of code on your own values.
- Library functions get their names from Rizin's signature database.
- Open files inside archives, packages, disk images and firmware. Attach debug files, libraries and sources.
- Scripts that you undo in one step, and [extensions](docs/scripts.md#extensions) that see only what you allow.
- An assistant that works with your own key or a model on your computer.
- Offline use, phones, keyboard, screen readers and [older browsers](docs/support.md#browsers).
- A [local MCP server](mcp/README.md), and an [online server](docs/server.md) you can run yourself. It replaces the hosted MCP.

### Changed

- The engine is Rizin 0.10.0 from its development branch instead of 0.9.1. A file of 100 MiB is analyzed in about an eighth of the time.
- A site loads only the engine it was built with.

### Your projects

- They stay in the browser. The new page copies them the first time it opens, so close windows of the old one.
- An earlier version shows them as they were before the update. To take newer work back, open **Project storage** and choose **Export library as v1**.
- Old `.rzwebprj` and `.rzdb` files still open.

### Limits

- There is no live debugging and no shell. A command that needs one says what to use instead.
- Some iPhones run out of memory with 16 MiB of code. [What is tested](docs/support.md) has the details.
