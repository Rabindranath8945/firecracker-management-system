export interface Category {
  snapshotRevision?: string;
  snapshotAt?: string;
  id: string;
  categoryCode: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  image?: string;
  isActive: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}
