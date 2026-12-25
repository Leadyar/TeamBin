// Type-safe i18next configuration. `resources.d.ts` is generated from
// src/locales/en.json by `npm run i18n:types`; do not edit it by hand.
import type Resources from "./resources";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: Resources["en"] };
    // t($ => $.section.key): typed keys with go-to-definition, close to the
    // former `t.section.key` dictionary access.
    enableSelector: true;
  }
}
