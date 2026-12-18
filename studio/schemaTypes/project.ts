import { defineArrayMember, defineField, defineType } from 'sanity';

export const projectType = defineType({
  name: 'project',
  title: 'Archive Project',
  type: 'document',
  fields: [
    defineField({
      name: 'title',
      title: 'Project title (Polish)',
      type: 'string',
      validation: (Rule) => Rule.required().max(90),
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: { source: 'title', maxLength: 64 },
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'year',
      title: 'Year',
      type: 'number',
      validation: (Rule) => Rule.required().integer().min(2020).max(2035),
    }),
    defineField({
      name: 'summary',
      title: 'Summary (Polish)',
      type: 'text',
      rows: 3,
      validation: (Rule) => Rule.required().max(400),
    }),
    defineField({
      name: 'photos',
      title: 'Project photos',
      type: 'array',
      of: [defineArrayMember({ type: 'mediaPhoto' })],
      validation: (Rule) => Rule.required().min(1),
    }),
  ],
});
