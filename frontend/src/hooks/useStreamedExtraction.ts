import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { streamFormExtraction, type ExtractionRequest } from '../api/formScannerApi';
import { applyExtractionEvent, type ExtractionProgress } from '../features/extraction/extractionView';

/** Extracts a filled form, keeping the values read so far up to date while the rest are read. */
export const useStreamedExtraction = () => {
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const mutation = useMutation({
    mutationFn: async (request: ExtractionRequest) => {
      setProgress(null);
      await streamFormExtraction(request, (event) =>
        setProgress((current) => applyExtractionEvent(current, event)),
      );
    },
  });
  return { ...mutation, progress };
};
