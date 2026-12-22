import { defineField, defineType } from 'sanity';

export const dropType = defineType({
  name: 'drop',
  title: 'Drop',
  type: 'document',
  fields: [
    defineField({
      name: 'number',
      title: 'Drop number',
      type: 'number',
      validation: (Rule) => Rule.required().integer().min(0),
    }),
    defineField({
      name: 'title',
      title: 'Drop title (Polish)',
      type: 'string',
      validation: (Rule) => Rule.required().min(3).max(80),
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: { source: 'title', maxLength: 64 },
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'opensAt',
      title: 'Opens at (UTC ISO)',
      type: 'datetime',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'closesAt',
      title: 'Closes at (UTC ISO, optional)',
      type: 'datetime',
      validation: (Rule) =>
        Rule.custom((value, context) => {
          if (!value) return true;
          const doc = context.document as { opensAt?: string } | undefined;
          if (!doc?.opensAt) return true;
          return Date.parse(value) > Date.parse(doc.opensAt)
            ? true
            : 'closesAt must be later than opensAt.';
        }),
    }),
    defineField({
      name: 'announceAt',
      title: 'Waitlist alert time (UTC ISO, optional)',
      type: 'datetime',
    }),
    defineField({
      name: 'maxItemsPerOrder',
      title: 'Max items per order across drop',
      type: 'number',
      initialValue: 3,
      validation: (Rule) => Rule.required().integer().min(1).max(20),
    }),
    defineField({
      name: 'holdMinutes',
      title: 'Checkout hold length (minutes)',
      type: 'number',
      initialValue: 10,
      validation: (Rule) => Rule.required().integer().min(3).max(30),
    }),
    defineField({
      name: 'isArchived',
      title: 'Show in archive (ended drop)',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({
      name: 'coverPhoto',
      title: 'Drop presentation photo (optional)',
      description:
        'Shown in the top hero on the home page. Falls back to Site Settings cover photo if empty.',
      type: 'mediaPhoto',
    }),
    defineField({
      name: 'coverVideo',
      title: 'Drop presentation video (optional, <= 10 s MP4)',
      description:
        'Optional hero loop for this drop. Starts muted with an optional sound button; its poster is the instant LCP image.',
      type: 'mediaVideo',
    }),
  ],
});
