# Models and loose files

A **model** is a product: photos, print settings, files, colors, parts and a store listing. A **loose file** is a 3MF,
STL, OBJ or G-code file in the farm's library that isn't part of a model. Both are under Models in the sidebar:

- **Models** is the hub's page at `/`.
- **Loose files** is the farm's page at `/apps/farm/app/files`: preview, download, Slice, Add to queue, Batch. "Show
  files of my models" brings back the ones the hub sent there for its models, each with a link to its model.

In the same way the slicer's settings, the farm's page at `/apps/farm/app/slicer`, are the **Settings** tab of Slicing.
The farm shows the hub's tabs only when the hub's sidebar says that the page is one (`farm_match` in `docs/nav-api.md`).
A farm without a hub has Files and Slicer in its own sidebar, as before. The addresses are the same either way.

## Make it a model

One file, or several picked with Select, become one draft model. The hub copies the files into its own library, takes
the farm's preview as the photo and opens the model. The files stay where they are in the farm, and the model remembers
their ids, so printing it uploads nothing again. The license starts as unknown: nothing can be pushed to a store until
someone says whose design it is.

| Call | Who | What |
|---|---|---|
| `GET /api/farm/files` | anyone who sees the hub | `loose` (how many, or `null` when the farm doesn't answer), `in_models` (farm file id to its model or quote), `may` (`make_model`, `upload`) |
| `POST /api/farm/files` | send work to the farm | one `file`, up to 800 MB, into the farm's library |
| `POST /api/farm/files/make-model` | edit models | `{"file_ids": [71, 72], "name": "Desk set"}`; without a name, the first file's |
