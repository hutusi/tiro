import { slugForUrl } from "@tiro/shared";
import { describeClipError } from "../errors.ts";
import { restoreLead } from "../restore-lead.ts";
import { el } from "./elements.ts";
import type { Removal } from "./removal.ts";
import type { PopupContext } from "./session.ts";
import type { SiteSaving } from "./site.ts";

/** Add missing lead (ADR 0053): put the dek and lead picture a clip recovered
 * into the article already saved, leaving the rest as it was. */
export interface LeadRepair {
  /** Offer it, for a page known to have been clipped from here. */
  offer(): void;
}

export function createLeadRepair(
  { config, vaultName, m, session, render }: PopupContext,
  removal: Removal,
  site: SiteSaving,
): LeadRepair {
  el.leadOffer.addEventListener("click", () => {
    const payload = session.body?.payload ?? null;
    const lead = payload?.lead ?? "";
    if (
      payload === null ||
      lead === "" ||
      session.lead === null ||
      session.lead.step === "adding" ||
      session.committing ||
      removal.holds() ||
      site.holds()
    ) {
      return;
    }
    const repair = session.lead;
    void (async () => {
      session.lead = { ...repair, step: "adding", problem: null };
      render();
      try {
        // Filed where a clip of this body would be: the payload's URL, the
        // one `commitClip` derives the slug from.
        const slug = await slugForUrl(payload.url);
        const outcome = await restoreLead(
          config,
          slug,
          { markdown: lead, hasMath: payload.hasMath },
          payload.markdown,
        );
        session.lead = {
          ...repair,
          step: outcome.kind,
          problem: null,
        };
      } catch (error) {
        console.error("adding the lead failed:", error);
        session.lead = {
          ...repair,
          step: "failed",
          problem: describeClipError(error, m),
        };
      }
      render();
    })();
  });

  return {
    offer() {
      session.lead = {
        step: "offered",
        vault: vaultName,
        problem: null,
      };
    },
  };
}
