import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { canSeparateVoices, listTranscriptionLanguages, type TranscriptionLanguage } from "../../lib/tauri/transcription";
import { languageOptions } from "../../lib/transcriptionLanguages";

const LANGUAGE_KEY = "teambin.transcription.language";
const SEPARATE_KEY = "teambin.transcription.separateVoices";

/**
 * The language and sources of the next recording, remembered on this device.
 * `refresh` reads again which languages are downloaded when it changes.
 */
export function useRecorderOptions(refresh: unknown, onError: (reason: unknown) => void) {
  const { locale } = useI18n();
  const [languages, setLanguages] = useState<TranscriptionLanguage[]>([]);
  const [language, setLanguage] = useState(() => localStorage.getItem(LANGUAGE_KEY) ?? locale);
  const [canSeparate, setCanSeparate] = useState(false);
  const [separate, setSeparate] = useState(() => localStorage.getItem(SEPARATE_KEY) !== "false");

  useEffect(() => {
    canSeparateVoices().then(setCanSeparate).catch(onError);
  }, [onError]);

  useEffect(() => {
    listTranscriptionLanguages().then(setLanguages).catch(onError);
  }, [refresh, onError]);

  return {
    language,
    options: useMemo(() => languageOptions(languages, locale), [languages, locale]),
    selected: languages.find((item) => item.id === language),
    chooseLanguage: (id: string) => {
      setLanguage(id);
      localStorage.setItem(LANGUAGE_KEY, id);
    },
    canSeparate,
    separate,
    chooseSeparate: (value: boolean) => {
      setSeparate(value);
      localStorage.setItem(SEPARATE_KEY, String(value));
    },
  };
}

type SelectProps = Pick<ReturnType<typeof useRecorderOptions>, "language" | "options" | "chooseLanguage"> & { className: string; disabled?: boolean };

export function RecorderLanguageSelect({ language, options, chooseLanguage, className, disabled }: SelectProps) {
  const { t } = useI18n();
  return (
    <select
      className={className}
      aria-label={t(($) => $.meetingsPage.transcript.language)}
      value={language}
      disabled={disabled}
      onChange={(event) => chooseLanguage(event.target.value)}
    >
      <optgroup label={t(($) => $.meetingsPage.transcript.mixed)}>
        {options.mixed.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </optgroup>
      <optgroup label={t(($) => $.meetingsPage.transcript.single)}>
        {options.single.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </optgroup>
    </select>
  );
}
