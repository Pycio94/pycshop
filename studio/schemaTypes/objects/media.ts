import { defineField, defineType } from 'sanity';

const MAX_VIDEO_BYTES = 6 * 1024 * 1024;

export const mediaPhotoType = defineType({
  name: 'mediaPhoto',
  title: 'Photo',
  type: 'image',
  options: {
    hotspot: true,
    metadata: ['lqip', 'palette'],
  },
  fields: [
    defineField({
      name: 'alt',
      title: 'Alt text (Polish)',
      type: 'string',
      description: 'Required unless marked decorative.',
      validation: (Rule) =>
        Rule.custom((value, context) => {
          const parent = context.parent as { isDecorative?: boolean } | undefined;
          if (parent?.isDecorative) return true;
          return value && value.trim().length > 0
            ? true
            : 'Alt text is required unless image is marked decorative.';
        }),
    }),
    defineField({
      name: 'caption',
      title: 'Caption (Polish)',
      type: 'string',
    }),
    defineField({
      name: 'isDecorative',
      title: 'Decorative image',
      type: 'boolean',
      initialValue: false,
    }),
  ],
  validation: (Rule) =>
    Rule.custom(async (value, context) => {
      const ref = (value as { asset?: { _ref?: string } } | undefined)?.asset?._ref;
      if (!ref) return true;
      const client = context.getClient({ apiVersion: '2025-01-01' });
      const dims = await client.fetch<{ width?: number; height?: number } | null>(
        '*[_id == $id][0].metadata.dimensions',
        { id: ref },
      );
      if (!dims?.width || !dims?.height) return true;
      const longEdge = Math.max(dims.width, dims.height);
      return longEdge >= 2000
        ? true
        : `Image long edge must be at least 2000 px (got ${longEdge} px).`;
    }),
});

export const mediaVideoType = defineType({
  name: 'mediaVideo',
  title: 'Short video (<= 10 s, <= 6 MB MP4)',
  type: 'object',
  fields: [
    defineField({
      name: 'fileMobile',
      title: 'Mobile MP4 (720p, <= 6 MB)',
      type: 'file',
      options: { accept: 'video/mp4' },
      validation: (Rule) =>
        Rule.required().custom(async (value, context) => {
          const ref = (value as { asset?: { _ref?: string } } | undefined)?.asset?._ref;
          if (!ref) return true;
          const client = context.getClient({ apiVersion: '2025-01-01' });
          const size = await client.fetch<number | null>('*[_id == $id][0].size', { id: ref });
          return !size || size <= MAX_VIDEO_BYTES
            ? true
            : `Video exceeds 6 MB hard limit (${size} bytes).`;
        }),
    }),
    defineField({
      name: 'fileDesktop',
      title: 'Desktop MP4 (1080p, <= 6 MB, optional)',
      type: 'file',
      options: { accept: 'video/mp4' },
      validation: (Rule) =>
        Rule.custom(async (value, context) => {
          const ref = (value as { asset?: { _ref?: string } } | undefined)?.asset?._ref;
          if (!ref) return true;
          const client = context.getClient({ apiVersion: '2025-01-01' });
          const size = await client.fetch<number | null>('*[_id == $id][0].size', { id: ref });
          return !size || size <= MAX_VIDEO_BYTES
            ? true
            : `Video exceeds 6 MB hard limit (${size} bytes).`;
        }),
    }),
    defineField({
      name: 'poster',
      title: 'Poster image (first frame)',
      type: 'mediaPhoto',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'durationSec',
      title: 'Duration (seconds, target <= 10, max 11)',
      type: 'number',
      validation: (Rule) => Rule.required().positive().max(11),
    }),
    defineField({
      name: 'hasAudio',
      title: 'Enable sound toggle (video has audio)',
      description:
        'Starts muted for browser autoplay compatibility and shows a Sound on/off button.',
      type: 'boolean',
      initialValue: false,
    }),
    defineField({
      name: 'isDecorative',
      title: 'Decorative video (aria-hidden)',
      type: 'boolean',
      initialValue: true,
    }),
    defineField({
      name: 'textAlternative',
      title: 'Text alternative (Polish, required if informative)',
      type: 'string',
      validation: (Rule) =>
        Rule.custom((value, context) => {
          const parent = context.parent as { isDecorative?: boolean } | undefined;
          if (parent?.isDecorative) return true;
          return value && value.trim().length > 0
            ? true
            : 'Provide a text alternative for non-decorative video.';
        }),
    }),
  ],
});
