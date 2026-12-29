import { useRef, type ButtonHTMLAttributes } from "react";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "onClick"> & {
  accept: string;
  multiple?: boolean;
  /** Take a photo with this camera where the device has one. */
  capture?: "environment" | "user";
  /** Called with at least one file. */
  onFiles: (files: File[]) => void;
};

/** A button that selects files on this computer. For documents of the library, use `LibraryPicker`. */
export function FileSelectButton({ accept, multiple, capture, onFiles, children, ...button }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button {...button} type="button" onClick={() => inputRef.current?.click()}>
        {children}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        capture={capture}
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // The same file can be selected again.
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}
