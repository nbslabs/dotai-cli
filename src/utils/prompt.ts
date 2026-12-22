export async function promptCheckbox<T extends string>(
  message: string,
  choices: { name: string; value: T; checked?: boolean }[]
): Promise<T[]> {
  const { checkbox } = await import('@inquirer/prompts')
  return checkbox<T>({
    message,
    choices: choices.map((c) => ({
      name: c.name,
      value: c.value,
      checked: c.checked ?? false,
    })),
  })
}

export async function promptInput(
  message: string,
  defaultValue?: string
): Promise<string> {
  const { input } = await import('@inquirer/prompts')
  return input({
    message,
    default: defaultValue,
  })
}

export async function promptConfirm(
  message: string,
  defaultValue = true
): Promise<boolean> {
  const { confirm } = await import('@inquirer/prompts')
  return confirm({
    message,
    default: defaultValue,
  })
}
