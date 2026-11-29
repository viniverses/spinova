import { zodResolver } from "@hookform/resolvers/zod";
import { useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "react-native";

import {
  useAddress,
  useCreateAddress,
  useUpdateAddress,
} from "@/hooks/use-address";
import { useLookupCep } from "@/hooks/use-lookup-cep";
import { addressSchema, type AddressFormValues } from "@/schemas/address";
import type { Address, CreateAddressInput } from "@/services/address";
import { formatCep, getApiErrorMessage } from "@/utils";

const DEFAULT_VALUES: AddressFormValues = {
  label: "Casa",
  zipCode: "",
  street: "",
  number: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
};

const toFormValues = (address: Address): AddressFormValues => ({
  label: address.label,
  zipCode: formatCep(address.zipCode),
  street: address.street,
  number: address.number,
  complement: address.complement ?? "",
  neighborhood: address.neighborhood ?? "",
  city: address.city,
  state: address.state,
});

const toPayload = (values: AddressFormValues): CreateAddressInput => ({
  label: values.label.trim(),
  street: values.street.trim(),
  number: values.number.trim(),
  complement: values.complement?.trim() || null,
  neighborhood: values.neighborhood?.trim() || null,
  city: values.city.trim(),
  state: values.state.trim().toUpperCase(),
  zipCode: values.zipCode.replace(/\D/g, ""),
  country: "BR",
});

export function useAddressEditor({ onSaved }: { onSaved: () => void }) {
  const {
    data: existingAddress,
    isLoading: isLoadingAddress,
    isFetching: isFetchingAddress,
    isError: hasLoadError,
    refetch: refetchAddress,
  } = useAddress();
  const createAddress = useCreateAddress();
  const updateAddress = useUpdateAddress();
  const lookupCepMutation = useLookupCep();

  const [cepNotice, setCepNotice] = useState<string | null>(null);
  const lastLoadedCepRef = useRef<string | null>(null);
  const hasInitializedRef = useRef(false);

  const form = useForm<AddressFormValues>({
    resolver: zodResolver(addressSchema),
    defaultValues: DEFAULT_VALUES,
    mode: "onSubmit",
  });
  const { clearErrors, reset, setError, setValue } = form;

  useEffect(() => {
    if (!existingAddress || hasInitializedRef.current) return;

    hasInitializedRef.current = true;
    lastLoadedCepRef.current = existingAddress.zipCode.replace(/\D/g, "");
    reset(toFormValues(existingAddress));
  }, [existingAddress, reset]);

  const lookupCep = useCallback(
    async (cepRaw: string) => {
      const digits = cepRaw.replace(/\D/g, "");
      if (digits.length !== 8) return;

      setCepNotice(null);
      clearErrors("zipCode");

      try {
        const result = await lookupCepMutation.mutateAsync(digits);
        if (result.logradouro) {
          setValue("street", result.logradouro, { shouldValidate: true });
        }
        if (result.bairro) {
          setValue("neighborhood", result.bairro, { shouldValidate: true });
        }
        if (result.localidade) {
          setValue("city", result.localidade, { shouldValidate: true });
        }
        if (result.uf) {
          setValue("state", result.uf, { shouldValidate: true });
        }

        if (lastLoadedCepRef.current && lastLoadedCepRef.current !== digits) {
          setValue("number", "");
          setValue("complement", "");
          clearErrors("number");
        }
        lastLoadedCepRef.current = digits;
        setCepNotice("Endereço preenchido via CEP!");
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : "Não foi possível localizar o CEP.";
        setError("zipCode", { message });
      }
    },
    [clearErrors, lookupCepMutation, setError, setValue],
  );

  const retryLoad = useCallback(() => {
    void refetchAddress();
  }, [refetchAddress]);

  const save = async (values: AddressFormValues) => {
    if (hasLoadError) return;

    try {
      const payload = toPayload(values);
      if (existingAddress) {
        await updateAddress.mutateAsync(payload);
      } else {
        await createAddress.mutateAsync(payload);
      }
      onSaved();
    } catch (error: unknown) {
      const message = getApiErrorMessage(
        error,
        error instanceof Error
          ? error.message
          : "Não foi possível salvar o endereço. Tente novamente.",
      );
      Alert.alert("Erro ao salvar endereço", message);
    }
  };

  const isSaving =
    form.formState.isSubmitting ||
    createAddress.isPending ||
    updateAddress.isPending;

  return {
    form,
    isLoading: isLoadingAddress || (hasLoadError && isFetchingAddress),
    isSaving,
    hasLoadError,
    isSearchingCep: lookupCepMutation.isPending,
    cepNotice,
    lookupCep,
    retryLoad,
    save,
  };
}
