import { Ionicons } from "@expo/vector-icons";
import BottomSheet, {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetScrollView,
  BottomSheetView,
} from "@gorhom/bottom-sheet";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ChatThreadSummary } from "@/services/chat";
import { formatRelativeThreadDate } from "@/utils";

export type ChatThreadsSheetProps = {
  visible: boolean;
  threads: ChatThreadSummary[];
  activeThreadId: string | null;
  isLoading: boolean;
  error: string | null;
  deletingThreadId: string | null;
  onClose: () => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onNewThread: () => void;
  onRetry: () => void;
};

function ThreadRow({
  thread,
  isActive,
  isDeleting,
  isConfirmingDelete,
  onSelect,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  thread: ChatThreadSummary;
  isActive: boolean;
  isDeleting: boolean;
  isConfirmingDelete: boolean;
  onSelect: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const title = thread.title?.trim() || "Conversa sem título";
  const timestamp = formatRelativeThreadDate(thread.updatedAt);

  return (
    <View
      className={`flex-row items-center gap-3 rounded-2xl border px-3.5 py-3 ${
        isActive
          ? "border-primary/40 bg-primary/10"
          : "border-white/10 bg-surface-base"
      }`}
    >
      <Pressable
        onPress={onSelect}
        disabled={isDeleting}
        accessibilityRole="button"
        accessibilityLabel={`Abrir conversa ${title}`}
        className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-80"
      >
        <View
          className={`h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            isActive ? "bg-primary/20" : "bg-white/5"
          }`}
        >
          <Ionicons
            name={isActive ? "chatbubble-ellipses" : "chatbubble-outline"}
            size={16}
            color={isActive ? "#E14842" : "#A3A3A3"}
          />
        </View>

        <View className="min-w-0 flex-1">
          <Text
            numberOfLines={1}
            className="font-golos-semibold text-sm text-white"
          >
            {title}
          </Text>
          <View className="mt-0.5 flex-row items-center gap-1.5">
            {isActive ? (
              <>
                <View className="h-1.5 w-1.5 rounded-full bg-primary" />
                <Text className="font-golos-semibold text-[11px] text-primary">
                  Ativa
                </Text>
                {timestamp ? (
                  <Text className="font-golos text-[11px] text-muted">·</Text>
                ) : null}
              </>
            ) : null}
            {timestamp ? (
              <Text className="font-golos text-[11px] text-muted">
                {timestamp}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>

      {isDeleting ? (
        <View className="h-8 w-8 items-center justify-center">
          <ActivityIndicator size="small" color="#E14842" />
        </View>
      ) : isConfirmingDelete ? (
        <View className="flex-row items-center gap-1.5">
          <Pressable
            onPress={onCancelDelete}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Cancelar exclusão"
            className="h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/5 active:opacity-70"
          >
            <Ionicons name="close" size={14} color="#FFFFFF" />
          </Pressable>
          <Pressable
            onPress={onConfirmDelete}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Confirmar exclusão de ${title}`}
            className="h-8 items-center justify-center rounded-full bg-primary px-3 active:opacity-80"
          >
            <Text className="font-golos-semibold text-xs text-white">
              Apagar
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          onPress={onRequestDelete}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Apagar conversa ${title}`}
          className="h-8 w-8 shrink-0 items-center justify-center rounded-full active:bg-white/10"
        >
          <Ionicons name="trash-outline" size={16} color="#8E8990" />
        </Pressable>
      )}
    </View>
  );
}

export function ChatThreadsSheet({
  visible,
  threads,
  activeThreadId,
  isLoading,
  error,
  deletingThreadId,
  onClose,
  onSelectThread,
  onDeleteThread,
  onNewThread,
  onRetry,
}: ChatThreadsSheetProps) {
  const insets = useSafeAreaInsets();
  const bottomSheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ["40%", "100%"], []);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setConfirmDeleteId(null);
    }
  }, [visible]);

  const handleSheetChanges = useCallback(
    (index: number) => {
      if (index === -1) {
        onClose();
      }
    },
    [onClose],
  );

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        pressBehavior="close"
        opacity={0.55}
      />
    ),
    [],
  );

  const handleSelect = (threadId: string) => {
    setConfirmDeleteId(null);
    bottomSheetRef.current?.close();
    onSelectThread(threadId);
  };

  const handleNew = () => {
    setConfirmDeleteId(null);
    bottomSheetRef.current?.close();
    onNewThread();
  };

  if (!visible) return null;

  return (
    <BottomSheet
      ref={bottomSheetRef}
      index={0}
      snapPoints={snapPoints}
      enableDynamicSizing={false}
      enablePanDownToClose
      onClose={onClose}
      onChange={handleSheetChanges}
      backdropComponent={renderBackdrop}
      topInset={insets.top}
      handleIndicatorStyle={{
        backgroundColor: "rgba(255, 255, 255, 0.3)",
        width: 64,
        height: 4,
      }}
      handleStyle={{
        backgroundColor: "#000000",
        borderTopLeftRadius: 26,
        borderTopRightRadius: 26,
        paddingTop: 12,
        paddingBottom: 8,
      }}
      backgroundStyle={{
        backgroundColor: "#000000",
        borderTopLeftRadius: 26,
        borderTopRightRadius: 26,
      }}
    >
      <BottomSheetView
        style={{
          flex: 1,
          height: "100%",
          backgroundColor: "#000000",
          paddingTop: 12,
          paddingHorizontal: 16,
          paddingBottom: Math.max(insets.bottom + 18, 18),
        }}
      >
        <View className="flex-row items-center justify-between pb-3.5">
          <View className="flex-row items-center gap-2">
            <Text className="font-sans text-xl font-bold text-white">
              Conversas
            </Text>
            {threads.length > 0 ? (
              <View className="rounded-full bg-white/10 px-2 py-0.5">
                <Text className="font-golos-semibold text-[11px] text-white/80">
                  {threads.length}
                </Text>
              </View>
            ) : null}
          </View>

          <Pressable
            onPress={handleNew}
            accessibilityRole="button"
            accessibilityLabel="Iniciar nova conversa"
            className="h-8 flex-row items-center gap-1 rounded-full border border-primary/35 bg-primary/15 px-3 active:opacity-80"
          >
            <Ionicons name="add" size={15} color="#E14842" />
            <Text className="font-golos-semibold text-xs text-primary">
              Nova
            </Text>
          </Pressable>
        </View>

        <View className="h-px w-full bg-white/10" />

        {isLoading && threads.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-3 px-6 py-8">
            <ActivityIndicator size="small" color="#E14842" />
            <Text className="font-golos text-sm text-muted">
              Carregando conversas…
            </Text>
          </View>
        ) : error && threads.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-3 px-6 py-8">
            <Ionicons name="cloud-offline-outline" size={28} color="#8E8990" />
            <Text className="text-center font-golos text-sm text-muted">
              {error}
            </Text>
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="Tentar novamente"
              className="mt-2 rounded-full border border-white/15 bg-surface-base px-4 py-2 active:opacity-70"
            >
              <Text className="font-golos-semibold text-xs text-white">
                Tentar novamente
              </Text>
            </Pressable>
          </View>
        ) : threads.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-2.5 px-6 py-8">
            <View className="mb-1 h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-surface-base">
              <Ionicons name="chatbubbles-outline" size={20} color="#8E8990" />
            </View>
            <Text className="font-sans text-base font-bold text-white">
              Nenhuma conversa ainda
            </Text>
            <Text className="max-w-xs text-center font-golos text-xs leading-5 text-muted">
              Suas conversas com o Curador Spinova ficam salvas aqui para você
              continuar quando quiser.
            </Text>
          </View>
        ) : (
          <BottomSheetScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingTop: 16,
              paddingBottom: 16,
              gap: 10,
            }}
          >
            {error ? (
              <View className="mb-1 flex-row items-center justify-between rounded-xl border border-primary/30 bg-primary/10 px-3 py-2">
                <Text className="flex-1 font-golos text-xs text-white/85">
                  {error}
                </Text>
                <Pressable onPress={onRetry} hitSlop={8}>
                  <Text className="ml-2 font-golos-semibold text-xs text-primary">
                    Atualizar
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {threads.map((thread) => (
              <ThreadRow
                key={thread.id}
                thread={thread}
                isActive={thread.id === activeThreadId}
                isDeleting={deletingThreadId === thread.id}
                isConfirmingDelete={confirmDeleteId === thread.id}
                onSelect={() => handleSelect(thread.id)}
                onRequestDelete={() => setConfirmDeleteId(thread.id)}
                onCancelDelete={() => setConfirmDeleteId(null)}
                onConfirmDelete={() => {
                  setConfirmDeleteId(null);
                  onDeleteThread(thread.id);
                }}
              />
            ))}
          </BottomSheetScrollView>
        )}
      </BottomSheetView>
    </BottomSheet>
  );
}
