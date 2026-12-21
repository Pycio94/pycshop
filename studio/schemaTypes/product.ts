import { defineArrayMember, defineField, defineType } from 'sanity';

export const productType = defineType({
  name: 'product',
  title: 'Product',
  type: 'document',
  fields: [
    defineField({
      name: 'title',
      title: 'Product title (Polish)',
      type: 'string',
      validation: (Rule) => Rule.required().min(2).max(80),
    }),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: { source: 'title', maxLength: 64 },
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'drop',
      title: 'Drop',
      type: 'reference',
      to: [{ type: 'drop' }],
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'position',
      title: 'Order in drop',
      type: 'number',
      initialValue: 1,
      validation: (Rule) => Rule.required().integer().min(1),
    }),
    defineField({
      name: 'shortStory',
      title: 'Short story / description (Polish)',
      type: 'text',
      rows: 4,
      validation: (Rule) => Rule.required().max(600),
    }),
    defineField({
      name: 'specs',
      title: 'Specifications (material, dimensions, mounting)',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'object',
          fields: [
            defineField({ name: 'label', type: 'string', validation: (Rule) => Rule.required() }),
            defineField({ name: 'value', type: 'string', validation: (Rule) => Rule.required() }),
          ],
        }),
      ],
    }),
    defineField({
      name: 'photos',
      title: 'Product photos (ordered for Reel & Gallery)',
      type: 'array',
      of: [defineArrayMember({ type: 'mediaPhoto' })],
      validation: (Rule) => Rule.required().min(1),
    }),
    defineField({
      name: 'videos',
      title: 'Optional short videos',
      type: 'array',
      of: [defineArrayMember({ type: 'mediaVideo' })],
    }),
    defineField({
      name: 'variants',
      title: 'Variants',
      type: 'array',
      validation: (Rule) => Rule.required().min(1),
      of: [
        defineArrayMember({
          type: 'object',
          fields: [
            defineField({
              name: 'sku',
              title: 'SKU (unique across catalog)',
              type: 'string',
              validation: (Rule) =>
                Rule.required()
                  .regex(/^[A-Z0-9-]+$/, { name: 'SKU uppercase alphanumeric + dashes' })
                  .custom(async (value, context) => {
                    if (!value) return true;
                    const client = context.getClient({ apiVersion: '2025-01-01' });
                    const currentId = context.document?._id?.replace(/^drafts\./, '');
                    const count = await client.fetch<number>(
                      `count(*[_type == "product" && !(_id in [$id, "drafts." + $id]) && $sku in variants[].sku])`,
                      { id: currentId ?? '', sku: value },
                    );
                    return count === 0 ? true : `SKU "${value}" already exists on another product.`;
                  }),
            }),
            defineField({
              name: 'label',
              title: 'Variant label (Polish)',
              type: 'string',
              validation: (Rule) => Rule.required().max(80),
            }),
            defineField({
              name: 'pricePln',
              title: 'Price (PLN, gross)',
              type: 'number',
              validation: (Rule) =>
                Rule.required()
                  .positive()
                  .custom((value) => {
                    if (value === undefined) return true;
                    return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6
                      ? true
                      : 'Price must be a multiple of 0.01 PLN.';
                  }),
            }),
            defineField({
              name: 'editionSize',
              title: 'Edition size',
              type: 'number',
              validation: (Rule) => Rule.required().integer().min(0),
            }),
            defineField({
              name: 'maxPerOrder',
              title: 'Max per order',
              type: 'number',
              initialValue: 1,
              validation: (Rule) => Rule.required().integer().min(1),
            }),
            defineField({
              name: 'parcelSize',
              title: 'InPost parcel size (XS Mini / A / B / C)',
              type: 'string',
              initialValue: 'A',
              options: { list: ['XS', 'A', 'B', 'C'] },
              validation: (Rule) => Rule.required(),
            }),
            defineField({
              name: 'weightG',
              title: 'Weight (grams)',
              type: 'number',
              validation: (Rule) => Rule.required().integer().positive(),
            }),
            defineField({
              name: 'linkedPhotoKey',
              title: 'Linked photo key (for VariantSelector sync)',
              type: 'string',
            }),
            defineField({
              name: 'isActive',
              title: 'Active for sale',
              type: 'boolean',
              initialValue: true,
            }),
          ],
        }),
      ],
    }),
    defineField({
      name: 'seoTitle',
      title: 'SEO title override',
      type: 'string',
      validation: (Rule) => Rule.max(70),
    }),
    defineField({
      name: 'seoDescription',
      title: 'SEO description override',
      type: 'text',
      rows: 2,
      validation: (Rule) => Rule.max(160),
    }),
  ],
});
