# changes

## next release

### new

- the page has a new frame: menus, an address field that also searches, a list of functions, a map of the file, an inspector and a status line. [the readme](README.md#what-is-in-the-app) lists the views.
- projects have a library with search, tags, copies and a history that says what each edit was. analysis runs in steps, can be stopped inside a step and goes on later.
- tables for symbols, types, classes, relocations, headers and more, each with filters and export. searches in the file and in memory. comparison of two files or two states of a project.
- edits of functions, blocks, variables, types and how an instruction is read, all with a way back.
- archives, packages, disk and firmware images open by the files inside. debug files, libraries and sources can be attached to a project, and a debug file can be looked up on a symbol server.
- scripts are undone in one step. extensions run apart from the page and get only the access that you allow.
- the page works offline once its offline build is installed, on phones, with the keyboard and with a screen reader, and in [older browsers](README.md#browsers).
- an assistant answers questions about the open program with your own key or a model on your computer. it changes nothing without your click, unless you allow that for a conversation.
- a [local server](mcp/README.md) gives MCP clients the same tools and projects.

### different

- the engine is rizin 0.10.0 from its dev branch, before it was 0.9.1. its patches and how it is compared with a native build are in [rzwasi](https://github.com/IndAlok/rzwasi). a pack of signatures for 0.9.1 is refused.
- the engine is pinned: a site loads exactly the engine that it was built with, and refuses another.
- hosted MCP is gone. [docs/server.md](docs/server.md) describes the online server that you can run yourself.
- JavaScript scripts see a fixed set of calls, `rz.apiVersion` counts their changes.

### your projects

- they stay in the browser and move into the new storage the first time the new page opens. their last save from the earlier version stays in the history of each.
- an earlier version cannot open that storage any more. before you go back, open **Project storage** on the home page, choose **Export library as v1**, open the files there in a private window or another browser and compare them. clear the site data only after that. they hold the current state only, and projects with a chosen processor or base are left out and named. an earlier version saves only the last parameter of a signature, and the new page restores the others where it can.
- `.rzwebprj` and `.rzdb` files of earlier versions still open. a file that does not say how far it was analyzed starts with unknown progress.
- close windows of the earlier version when the page asks for it. it waits for them.

what is tested and what is not: [docs/support.md](docs/support.md). how a site goes back: [readme](README.md#go-back-to-an-earlier-build).
