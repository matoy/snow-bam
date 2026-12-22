import { useState, type InputHTMLAttributes } from 'react';

interface NoAutofillInputProps extends InputHTMLAttributes<HTMLInputElement> {
  lockUntilFocus?: boolean;
}

/**
 * Prevents browsers and password managers from eagerly pre-filling admin configuration fields
 * with the user's saved login credentials.
 */
export function NoAutofillInput({
  type = 'text',
  lockUntilFocus = false,
  onFocus,
  onPointerDown,
  ...rest
}: NoAutofillInputProps) {
  const [unlocked, setUnlocked] = useState(!lockUntilFocus);
  return (
    <input
      type={type}
      autoComplete={type === 'password' ? 'new-password' : 'off'}
      aria-autocomplete="none"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-lpignore="true"
      data-1p-ignore="true"
      data-bwignore="true"
      data-keeper-ignore="true"
      data-keeper-lock-disabled="true"
      data-form-type="other"
      readOnly={!unlocked}
      onFocus={(e) => {
        if (!unlocked) setUnlocked(true);
        onFocus?.(e);
      }}
      onPointerDown={(e) => {
        if (!unlocked) setUnlocked(true);
        onPointerDown?.(e);
      }}
      {...rest}
    />
  );
}
