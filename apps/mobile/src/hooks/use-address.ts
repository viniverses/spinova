import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createAddress,
  getAddress,
  updateAddress,
  type CreateAddressInput,
  type UpdateAddressInput,
} from "@/services/address";

export const addressQueryKey = ["address"] as const;

export const useAddress = () =>
  useQuery({
    queryKey: addressQueryKey,
    queryFn: getAddress,
  });

export const useCreateAddress = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CreateAddressInput) => createAddress(payload),
    onSuccess: (address) => {
      queryClient.setQueryData(addressQueryKey, address);
    },
  });
};

export const useUpdateAddress = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: UpdateAddressInput) => updateAddress(payload),
    onSuccess: (address) => {
      queryClient.setQueryData(addressQueryKey, address);
    },
  });
};

export { useLookupCep } from "./use-lookup-cep";
