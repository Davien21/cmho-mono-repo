export const ActivityTypes = {
  // Stock operations
  ADD_STOCK: "add_stock",
  REDUCE_STOCK: "reduce_stock",

  // Inventory item operations
  CREATE_INVENTORY_ITEM: "create_inventory_item",
  UPDATE_INVENTORY_ITEM: "update_inventory_item",
  DELETE_INVENTORY_ITEM: "delete_inventory_item",

  // Category operations
  CREATE_INVENTORY_CATEGORY: "create_inventory_category",
  UPDATE_INVENTORY_CATEGORY: "update_inventory_category",
  DELETE_INVENTORY_CATEGORY: "delete_inventory_category",

  // Unit operations
  CREATE_INVENTORY_UNIT: "create_inventory_unit",
  UPDATE_INVENTORY_UNIT: "update_inventory_unit",
  DELETE_INVENTORY_UNIT: "delete_inventory_unit",

  // Supplier operations
  CREATE_SUPPLIER: "create_supplier",
  UPDATE_SUPPLIER: "update_supplier",
  DELETE_SUPPLIER: "delete_supplier",

  // Media operations (formerly Gallery)
  CREATE_MEDIA_ITEM: "create_media_item",
  UPDATE_MEDIA_ITEM: "update_media_item",
  DELETE_MEDIA_ITEM: "delete_media_item",

  // Admin operations
  CREATE_ADMIN: "create_admin",
  UPDATE_ADMIN: "update_admin",
  DISABLE_ADMIN: "disable_admin",

  // Sign-in operations
  SIGN_IN: "sign_in",
  SIGN_OUT: "sign_out",
  REMOTE_SIGN_OUT: "remote_sign_out",

  // Home care operations
  CARE_VIEW: "care_view",
  CARE_CREATE: "care_create",
  CARE_UPDATE: "care_update",
} as const;

export type ActivityType = (typeof ActivityTypes)[keyof typeof ActivityTypes];

export interface IActivityRecord {
  // Core identification
  type: ActivityType; // e.g., "add_stock", "create_inventory_item", "update_category"
  module: string; // "inventory", "salary", "admin"

  // Entities affected (max 3)
  entities: Array<{
    id: string; // MongoDB ObjectId
    name: string; // Model/collection name: "inventory-item", "category", "stock-entry"
  }>;

  // Performer information (denormalized for easy display)
  performer: {
    id: string; // MongoDB ObjectId
    name: string; // Denormalized name for quick display
  };

  // Pre-formatted description
  description: string; // e.g., "Added 50 units of Ethanol", "Created category Pharmaceuticals"

  // Flexible metadata (completely open for any activity-specific data)
  metadata: {
    [key: string]: any;
  };

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
}
