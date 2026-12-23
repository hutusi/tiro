import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { shipsInPage } from "./src/lib/page-scripts.ts";
import { isSitemapEligible } from "./src/lib/unlisted-slugs.ts";
import { vaultWatcher } from "./src/lib/vault-watch.ts";

export default defineConfig({
  // The custom domain; the generated *.pages.dev URL also still serves the site.
  site: "https://tiro.ainaive.com",
  output: "static",
  // The category index has no page since ADR 0031, so its old URL goes home;
  // the settings page is gone since ADR 0057, its preferences moved into the
  // reader. Plus the shortcut to the one collection every vault has. Static
  // output renders
  // these as meta-refresh pages; public/_redirects gives Cloudflare Pages the
  // same map as real 301s at the edge.
  redirects: {
    "/categories/": "/",
    "/favorites/": "/collections/favorites/",
    "/settings/": "/",
  },
  // An unlisted article is still built and still reachable; the sitemap is
  // where it would otherwise be handed to every crawler. The reader also sends
  // `noindex` for one — robots.txt deliberately says nothing, since that file
  // is public and would publish the list being hidden.
  integrations: [sitemap({ filter: isSitemapEligible }), vaultWatcher()],
  vite: {
    plugins: [tailwindcss()],
    build: { assetsInlineLimit: shipsInPage },
  },
});
