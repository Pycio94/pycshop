import { dropType } from './drop';
import { mediaPhotoType, mediaVideoType } from './objects/media';
import { pageType } from './page';
import { productType } from './product';
import { projectType } from './project';
import { siteSettingsType } from './siteSettings';

export const schemaTypes = [
  mediaPhotoType,
  mediaVideoType,
  siteSettingsType,
  dropType,
  productType,
  projectType,
  pageType,
];
