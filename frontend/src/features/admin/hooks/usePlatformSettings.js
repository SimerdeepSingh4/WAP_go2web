import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/api/client";

const queryKey = ["platformSettings"];

export function usePlatformSettings() {
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get("/settings/platform", { signal })).data,
  });
}

export function useUpdatePlatformSettings(options = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (changes) => (await api.patch("/settings/platform", changes)).data,
    onSuccess: (data) => {
      client.setQueryData(queryKey, (previous) => ({ ...previous, ...data }));
      client.invalidateQueries({ queryKey });
      client.invalidateQueries({ queryKey: ["creditRates"] });
      options.onSuccess?.(data);
    },
    onError: options.onError,
  });
}
