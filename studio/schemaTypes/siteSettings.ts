import { defineField, defineType } from 'sanity';

export const siteSettingsType = defineType({
  name: 'siteSettings',
  title: 'Site Settings',
  type: 'document',
  fields: [
    defineField({
      name: 'brandName',
      title: 'Brand name',
      type: 'string',
      validation: (Rule) => Rule.required().min(2).max(40),
    }),
    defineField({
      name: 'heroEyebrow',
      title: 'Hero eyebrow (Polish)',
      type: 'string',
      validation: (Rule) => Rule.required().max(60),
    }),
    defineField({
      name: 'heroHeadline',
      title: 'Hero headline (Polish)',
      type: 'string',
      validation: (Rule) => Rule.required().max(120),
    }),
    defineField({
      name: 'heroLead',
      title: 'Hero lead copy (Polish)',
      type: 'text',
      rows: 3,
      validation: (Rule) => Rule.required().max(280),
    }),
    defineField({
      name: 'heroCoverPhoto',
      title: 'Hero cover photo (LCP image)',
      type: 'mediaPhoto',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'seoDefaultTitle',
      title: 'Default SEO title',
      type: 'string',
      validation: (Rule) => Rule.required().max(70),
    }),
    defineField({
      name: 'seoDefaultDescription',
      title: 'Default SEO description',
      type: 'text',
      rows: 2,
      validation: (Rule) => Rule.required().max(160),
    }),
  ],
});
