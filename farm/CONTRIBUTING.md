# Contributing to OpenPrintHQ Farm

OpenPrintHQ Farm is the print farm part of OpenPrintHQ, served under the hub's name. It lives in `farm/` of
[norjms/openprinthq](https://github.com/norjms/openprinthq); its own repository, `norjms/openprinthq-farm`, is
archived. It grew from the standalone [OpenPrintHQ](https://github.com/norjms/openprinthq-classic) project, which
is retired: changes are made here.

The repository's [CONTRIBUTING.md](../CONTRIBUTING.md) applies to the farm too: how to run the tests, the CI jobs
and the conventions.

## How changes get in

1. Fork `norjms/openprinthq` and make your change on a branch.
2. Open a pull request against `main`. The farm's checks (`farm-web`, `farm-control-plane`,
   `farm-orcaslicer-addon`, `farm-images`) build the web app (at the root and under `/apps/farm`), check and test
   the control plane and the OrcaSlicer add-on, and build the images; the rest of the repository's checks run too.
3. Sign the Contributor License Agreement. The first time you open a pull request, the CLA check comments
   with a sentence to post; once you post it, your signature covers every later pull request too. Read the
   agreement in the repository's [`CLA.md`](../CLA.md) first.
4. Changes reach `main` only through a pull request with passing checks and a signed CLA.

## License

The farm is under the GNU Affero General Public License, version 3 (`LICENSE`). By signing the CLA you
also allow the maintainer to offer your contribution under other terms (section 2 of [`CLA.md`](../CLA.md)).
