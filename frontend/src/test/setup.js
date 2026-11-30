// Setup común de los tests de componentes: matchers de jest-dom (toBeDisabled,
// toHaveTextContent…) y limpieza del DOM entre tests.
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
})
