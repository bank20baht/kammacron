import { defineCollection } from 'astro:content'
import { z } from 'astro/zod'
import { docsLoader, i18nLoader } from '@astrojs/starlight/loaders'
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema'
import { isStickerName } from '@20baht/stickers/load'

export const collections = {
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({
        /** One sticker beside the title of a guide with no scene behind it (components/PageTitle.astro); a name not in the set fails the build. */
        sticker: z
          .string()
          .refine(isStickerName, { error: 'not a @20baht/stickers name' })
          .optional(),
      }),
    }),
  }),
}
