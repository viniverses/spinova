import { Ionicons } from "@expo/vector-icons";
import { FormProvider, useFormContext } from "react-hook-form";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { AddressCepField } from "@/components/address/address-cep-field";
import { FormField } from "@/components/ui/form-field";
import { useAddressEditor } from "@/hooks/use-address-editor";
import type { AddressFormValues } from "@/schemas/address";

function AddressFields({
  isLoading,
  isSaving,
  hasLoadError,
  isSearchingCep,
  cepNotice,
  lookupCep,
  onRetryLoad,
  onSave,
}: {
  isLoading: boolean;
  isSaving: boolean;
  hasLoadError: boolean;
  isSearchingCep: boolean;
  cepNotice: string | null;
  lookupCep: (cep: string) => void;
  onRetryLoad: () => void;
  onSave: () => void;
}) {
  const { control } = useFormContext<AddressFormValues>();
  const isDisabled = isLoading || isSaving || hasLoadError;
  const buttonLabel = isLoading
    ? "Carregando..."
    : isSaving
      ? "Salvando..."
      : "Salvar endereço";

  return (
    <View className="mt-6 gap-4">
      {hasLoadError ? (
        <View className="rounded-xl border border-error/40 bg-error/10 p-3.5">
          <Text className="font-golos text-sm text-white">
            Não foi possível carregar seu endereço salvo.
          </Text>
          <Pressable
            onPress={onRetryLoad}
            accessibilityRole="button"
            accessibilityLabel="Tentar carregar endereço novamente"
            className="mt-2 self-start"
          >
            <Text className="font-golos-semibold text-sm text-primary">
              Tentar novamente
            </Text>
          </Pressable>
        </View>
      ) : null}

      <AddressCepField
        disabled={isDisabled}
        isSearching={isSearchingCep}
        notice={cepNotice}
        onLookup={lookupCep}
      />

      <FormField
        control={control}
        name="street"
        label="Logradouro / Rua *"
        placeholder="Ex: Av. Paulista, Rua dos Discos"
        accessibilityLabel="Logradouro"
        disabled={isDisabled}
      />

      <View className="flex-row gap-3">
        <View className="flex-1">
          <FormField
            control={control}
            name="number"
            label="Número *"
            placeholder="123"
            accessibilityLabel="Número"
            keyboardType="default"
            disabled={isDisabled}
          />
        </View>
        <View className="flex-1">
          <FormField
            control={control}
            name="complement"
            label="Complemento"
            placeholder="Apto, Bloco (opcional)"
            accessibilityLabel="Complemento"
            disabled={isDisabled}
          />
        </View>
      </View>

      <FormField
        control={control}
        name="neighborhood"
        label="Bairro"
        placeholder="Ex: Bela Vista, República"
        accessibilityLabel="Bairro"
        disabled={isDisabled}
      />

      <View className="flex-row gap-3">
        <View className="flex-[2]">
          <FormField
            control={control}
            name="city"
            label="Cidade *"
            placeholder="São Paulo"
            accessibilityLabel="Cidade"
            disabled={isDisabled}
          />
        </View>
        <View className="flex-1">
          <FormField
            control={control}
            name="state"
            label="UF *"
            placeholder="SP"
            accessibilityLabel="Estado"
            maxLength={2}
            autoCapitalize="characters"
            transform={(text) => text.toUpperCase()}
            disabled={isDisabled}
          />
        </View>
      </View>

      <FormField
        control={control}
        name="label"
        label="Identificador do endereço *"
        placeholder="Ex: Casa, Trabalho"
        accessibilityLabel="Identificador"
        disabled={isDisabled}
      />

      <Pressable
        onPress={onSave}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel="Salvar endereço"
        className="mt-6 min-h-[50px] flex-row items-center justify-center gap-2 rounded-[11px] bg-primary px-5 active:opacity-85 disabled:bg-[#4D474E]"
      >
        <Text className="font-sans text-xl text-white">{buttonLabel}</Text>
        {isLoading || isSaving ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Ionicons name="checkmark" size={24} color="#FFFFFF" />
        )}
      </Pressable>
    </View>
  );
}

export function AddressForm({ onSaved }: { onSaved: () => void }) {
  const editor = useAddressEditor({ onSaved });

  return (
    <FormProvider {...editor.form}>
      <AddressFields
        isLoading={editor.isLoading}
        isSaving={editor.isSaving}
        hasLoadError={editor.hasLoadError}
        isSearchingCep={editor.isSearchingCep}
        cepNotice={editor.cepNotice}
        lookupCep={editor.lookupCep}
        onRetryLoad={editor.retryLoad}
        onSave={editor.form.handleSubmit(editor.save)}
      />
    </FormProvider>
  );
}
