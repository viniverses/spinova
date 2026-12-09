import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useState } from "react";

import {
  type ChatThreadSummary,
  deleteChatThread,
  listChatThreads,
} from "@/services/chat";

export const chatThreadsQueryKey = ["chat", "threads"] as const;

const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export function useChatThreads() {
  const queryClient = useQueryClient();
  const [mutationError, setMutationError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: chatThreadsQueryKey,
    queryFn: ({ signal }) => listChatThreads(signal),
  });

  const deleteMutation = useMutation({
    mutationFn: (threadId: string) => deleteChatThread(threadId),
    onMutate: () => {
      setMutationError(null);
    },
    onSuccess: (_data, deletedId) => {
      queryClient.setQueryData<ChatThreadSummary[]>(
        chatThreadsQueryKey,
        (prev) => prev?.filter((item) => item.id !== deletedId) ?? [],
      );
      void queryClient.invalidateQueries({ queryKey: chatThreadsQueryKey });
    },
    onError: (error) => {
      setMutationError(
        getErrorMessage(error, "Não foi possível apagar esta conversa."),
      );
    },
  });

  const refreshThreads = useCallback(async () => {
    setMutationError(null);
    await query.refetch();
  }, [query]);

  const invalidateThreads = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: chatThreadsQueryKey });
  }, [queryClient]);

  const removeThread = useCallback(
    async (threadId: string): Promise<boolean> => {
      try {
        await deleteMutation.mutateAsync(threadId);
        return true;
      } catch {
        return false;
      }
    },
    [deleteMutation],
  );

  const error =
    mutationError ??
    (query.error
      ? getErrorMessage(
          query.error,
          "Não foi possível carregar o histórico de conversas.",
        )
      : null);

  return {
    threads: query.data ?? [],
    isLoadingThreads: query.isLoading || query.isRefetching,
    threadsError: error,
    deletingThreadId: deleteMutation.isPending
      ? (deleteMutation.variables ?? null)
      : null,
    refreshThreads,
    invalidateThreads,
    removeThread,
  };
}
