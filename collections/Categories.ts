import type { CollectionConfig } from "payload";
import { authenticated, publishedOrAuthenticated } from "./access";
import { emptyStringToNull } from "./hooks";
import { cmsAfterChange, cmsAfterDelete } from "../lib/cms/revalidate";
import { collectionVersions } from "./versions";

export const Categories: CollectionConfig = {
  slug: "categories",
  admin: {
    useAsTitle: "name",
    defaultColumns: ["name", "slug", "updatedAt"],
    group: "Content",
  },
  access: {
    create: authenticated,
    delete: authenticated,
    read: publishedOrAuthenticated,
    update: authenticated,
  },
  versions: collectionVersions,
  hooks: {
    beforeValidate: [emptyStringToNull],
    afterChange: [cmsAfterChange("categories")],
    afterDelete: [cmsAfterDelete("categories")],
  },
  fields: [
    {
      name: "name",
      type: "text",
      required: true,
    },
    {
      name: "slug",
      type: "text",
      unique: true,
      index: true,
    },
    {
      name: "legacyId",
      type: "text",
      unique: true,
      index: true,
    },
    {
      name: "sourceUrl",
      type: "text",
      index: true,
    },
  ],
};
