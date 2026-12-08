import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { streamFormExtraction, type ExtractionRequest } from '../api/formScannerApi';
import { applyExtractionEvent, type ExtractionProgress } from '../features/extraction/extractionView';
import { stageAfterEvent, type WorkflowStage } from '../features/extraction/workflowStages';

/**
 * Extracts a filled form, keeping the values read so far up to date while the rest are read, and
 * the stage of the work the scan is at.
 */
export const useStreamedExtraction = () => {
  const [progress, setProgress] = useState<ExtractionProgress | null>(null);
  const [stage, setStage] = useState<WorkflowStage>('uploading');
  const mutation = useMutation({
    mutationFn: async (request: ExtractionRequest) => {
      setProgress(null);
      setStage('uploading');
      await streamFormExtraction(request, (event) => {
        setProgress((current) => applyExtractionEvent(current, event));
        setStage((current) => stageAfterEvent(current, event));
      });
    },
  });
  return { ...mutation, progress, stage };
};
