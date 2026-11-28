import type {
  IOrderRepository,
  OrderPage,
} from "../../domain/repositories/order.repository.interface.ts";

export const DEFAULT_ORDER_PAGE_SIZE = 20;
export const MAX_ORDER_PAGE_SIZE = 50;

export interface ListOrdersInput {
  userId: string;
  page?: number;
  pageSize?: number;
}

export interface ListOrders {
  execute(input: ListOrdersInput): Promise<OrderPage>;
}

export class ListOrdersUseCase implements ListOrders {
  private readonly orderRepository: IOrderRepository;

  constructor(orderRepository: IOrderRepository) {
    this.orderRepository = orderRepository;
  }

  public async execute(input: ListOrdersInput): Promise<OrderPage> {
    const page = Math.max(1, input.page ?? 1);
    const pageSize = Math.max(
      1,
      Math.min(MAX_ORDER_PAGE_SIZE, input.pageSize ?? DEFAULT_ORDER_PAGE_SIZE),
    );

    const result = await this.orderRepository.listByUser(
      input.userId,
      page,
      pageSize,
    );

    return result;
  }
}
