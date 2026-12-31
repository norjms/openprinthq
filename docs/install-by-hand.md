# Install OpenPrintHQ by hand

For people who know Docker and already run a reverse proxy or a sign-in service. Everyone else: use the OpenPrintHQ
installer, which sets up all of this and more from a web page ([Install OpenPrintHQ](guide-install.md)).

By hand you get the hub with its slicer first, then a sign-in service for it, then the print farm with its engine. The hub
alone works as a library of models that it can slice; printers need the farm.

**Hosting OpenPrintHQ for others, or paid to set it up?** This is the way to do it: the installer's agreement doesn't allow
it to be used for that. The hub, the farm, the engine and the slicer are free software under the GNU AGPL-3.0. It lets you do
both, and it says what you owe the people you do it for.

This page uses 192.0.2.10 for your computer's address. Put your own in its place.

## Start the hub

You need Docker with its Compose plugin, git, and about 4 GB of memory while it builds.

```sh
git clone https://github.com/norjms/openprinthq.git
cd openprinthq
cp compose.example.yml compose.yml
cat > .env <<END
HUB_PUBLIC_URL=http://192.0.2.10:8080
HUB_DB_PASSWORD=$(openssl rand -hex 24)
HUB_SESSION_SECRET=$(openssl rand -hex 32)
HUB_SLICER_TOKEN=$(openssl rand -hex 32)
END
sh farm/images.sh | sed -n 's/^OPHQ_SLICER_IMAGE/HUB_SLICER_IMAGE/p' >> .env
docker compose up -d --build --wait
docker compose logs web worker | grep "setup token"
```

`HUB_PUBLIC_URL` is the address people type, exactly: signing in comes back to it. Keep `.env`: the hub locks stored
passwords with a key made from `HUB_SESSION_SECRET`.

The last line before `docker compose` picks the slicer's image that belongs to the current version. It is a download of about
600 MB. Nothing more is needed for it: a model's **Print** tab and the **Slicing** page use it once people can sign in.

Open `http://192.0.2.10:8080/setup`, enter the setup token from the log and a name for your workspace, and press **Finish
setup**. Keep the API key it shows if a script of yours will connect services; otherwise you do not need it.

## Give people a way to sign in

The hub keeps no passwords. People sign in at an OpenID Connect provider, and the hub only learns who they are. Without one
the **Sign in** button says so, and nobody gets in.

The hub needs three things from the provider:

- a client (Authentik calls it an application with a provider) of the confidential kind, with the redirect address
  `http://192.0.2.10:8080/auth/callback`: your `HUB_PUBLIC_URL` followed by `/auth/callback`
- a `groups` claim in the `profile` scope, or a scope named `groups`
- two groups: `hub-admins`, whose first member to sign in owns the hub, and `hub-users`, whose members may sign in

With **Authentik**, tried with version 2026.11. It starts only once its own `.env` says where people reach it, such as
`AUTHENTIK_WEB__BASE_URL=http://192.0.2.10:9000`:

1. **Directory**, **Groups**: create `hub-admins` and `hub-users`. Open `hub-admins` and add yourself under **Users**. Your own
   user needs an email address and a name.
2. **Applications**, **Applications**, **New Application**. Name it `OpenPrintHQ`, with the slug `openprinthq`.
3. Choose **OAuth2/OpenID Provider**. Pick an authorization flow; the one with implicit consent asks no extra question.
4. Leave **Client type** at **Confidential** and **Grant types** with **Authorization Code** on. Under **Redirect URIs**, add
   `http://192.0.2.10:8080/auth/callback`, strict. Pick a **Signing Key**.
5. Finish, then open the provider: it shows the client ID, the client secret and **OpenID Configuration Issuer**.

Add them to `.env`:

```text
HUB_OIDC_ISSUER=http://192.0.2.10:9000/application/o/openprinthq/
HUB_OIDC_CLIENT_ID=the client ID
HUB_OIDC_CLIENT_SECRET=the client secret
```

Then `docker compose up -d`, open `http://192.0.2.10:8080` and sign in. **People** should show you as the owner.

The hub's container must reach the issuer's address too, and the browser must reach the same one. Other settings, such as
another name for the groups or a private certificate authority, are in [configuration.md](configuration.md), Sign-in.

## Add the print farm

The farm is the part that talks to printers. It is a stack of its own, in `farm/`:

```sh
cd farm
cp .env.single.example .env      # fill in the three secrets: openssl rand -hex 32
sh images.sh >> .env             # the images of the current version, which fit each other
docker compose -f docker-compose.single.yml up -d
```

The line `OPHQ_TEAM_MODE=1` in `.env` makes the hub's **People** page decide who may use which printer. The owner of the farm is
whoever is in the sign-in service's group `openprinthq-owners`. To use the hub's groups instead, add these two lines:

```text
OPHQ_OWNER_GROUP=hub-admins
OPHQ_USER_GROUP=hub-users
```

It has no sign-in of its own either: it believes what your reverse proxy says about who is asking, and only with a secret the
proxy adds. [farm/docs/single-tenant.md](../farm/docs/single-tenant.md) says what the proxy must send. Until it does, every
page of the farm refuses.

Then connect the two:

1. Open the farm through your proxy and press **Set up the farm**. Its first person becomes its owner.
2. In **Farm settings**, under **Keys**, **Farm keys**, make a key that may **control** the farm.
3. In the hub, open **Admin**, **Connections**, **Farm**. Enter the farm's address as the hub's container reaches it, such as
   `http://192.0.2.10:8088/apps/farm`, and the key. Press **Save and test**.

From then on the farm's settings are in the hub too, on its one **Settings** page.

The farm's printers then show in the hub, and the farm reports to the hub by itself within ten minutes.

## What you do yourself

The installer does these for you; by hand they are yours: certificates and names, backups of both databases and the
volumes, updates (`git pull` and `docker compose up -d --build` for the hub; for the farm take the old image lines out of
`.env`, run `sh images.sh >> .env` and start it again; the same for the slicer's line in the hub's `.env`), and the optional
parts such as adjustable models (`openscad/`), the model library, the desktop apps and Laser Crafting.
