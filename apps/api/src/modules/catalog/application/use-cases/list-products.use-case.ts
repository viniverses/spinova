import type { ProductCatalogPage } from "../../domain/product.types.ts";
import type { IProductRepository } from "../../domain/repositories/product.repository.interface.ts";
import {
  normalizeProductListFilters,
  type ProductListInput,
} from "../product-list-filters.ts";

export interface ListProducts {
  execute(input: ProductListInput): Promise<ProductCatalogPage>;
}

export class ListProductsUseCase implements ListProducts {
  constructor(private readonly productRepository: IProductRepository) {}

  async execute(input: ProductListInput): Promise<ProductCatalogPage> {
    const filters = normalizeProductListFilters(input);
    return this.productRepository.list(filters);
  }
}
