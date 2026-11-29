export {
  createAddressRoutes,
  type AddressRoutesDependencies,
} from "./infra/http/address.routes.ts";
export {
  type CreateAddress,
  CreateAddressUseCase,
} from "./application/use-cases/create-address.use-case.ts";
export {
  type DeleteAddress,
  DeleteAddressUseCase,
} from "./application/use-cases/delete-address.use-case.ts";
export {
  type GetAddress,
  GetAddressUseCase,
} from "./application/use-cases/get-address.use-case.ts";
export {
  type UpdateAddress,
  UpdateAddressUseCase,
} from "./application/use-cases/update-address.use-case.ts";
export type * from "./domain/address.types.ts";

export type * from "./application/ports/delivery-address-reader.interface.ts";
