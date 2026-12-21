// Contraseñas débiles que la política rechaza aunque cumplan el largo (D4.3C). Solo la valida el backend:
// la lista no viaja al navegador.
//
// Coincidencia exacta con la contraseña completa, sin distinguir mayúsculas. No se rechaza por contener
// una de estas palabras: "lafederala2026" no se acepta, pero una frase que la incluya sí. La minúscula se
// usa solo para comparar; la contraseña se guarda tal cual se escribió.
//
// Para mantenerla: agregar entradas en minúsculas, de PASSWORD_MIN caracteres o más (las más cortas ya las
// rechaza el mínimo) y sin repetir. tests/unit/validations/password.validation.test.ts lo comprueba.
export const PASSWORDS_DEBILES: readonly string[] = [
    // Secuencias y repeticiones
    '123456789012', '1234567890123', '12345678901234', '123456789123', '1234567891011',
    '123123123123', '111111111111', '000000000000', '121212121212', '123321123321',
    '098765432109', '987654321098', '012345678901', 'aaaaaaaaaaaa', 'abcdefghijkl',
    'abc123456789', 'abcd12345678', 'abcabcabcabc',
    // Teclado
    'qwertyuiopas', 'qwertyuiop12', 'qwertyuiop123', 'qwerty123456', 'qwerty1234567',
    'qwertyqwerty', 'asdfghjkl123', 'asdfghjklñ12', '1q2w3e4r5t6y', '1qaz2wsx3edc',
    'zaq12wsxcde3', 'qazwsxedcrfv', 'zxcvbnm12345',
    // Palabras de contraseña habituales
    'password1234', 'password12345', 'password123!', 'password123456', 'passwordpassword',
    'iloveyou1234', 'contraseña123', 'contraseña1234', 'contrasena123', 'contrasena1234',
    'micontraseña', 'micontrasena', 'contraseñasegura', 'contrasenasegura', 'clavesegura123',
    'administrador', 'administrador1', 'administrador123', 'admin1234567', 'admin12345678',
    'adminadmin123', 'bienvenido123', 'bienvenido1234', 'bienvenida123', 'cambiarclave123',
    // Contexto del Club
    'lafederala123', 'lafederala1234', 'lafederala2025', 'lafederala2026', 'lafederala2027',
    'federala1234', 'federala12345', 'federala2026', 'clubdecampo1', 'clubdecampo123',
    'clublafederala', 'clubdecampolafederala', 'argentina1234', 'argentina2026', 'buenosaires123',
];

const DEBILES = new Set(PASSWORDS_DEBILES);

export const esPasswordDebil = (password: string): boolean => DEBILES.has(password.toLowerCase());
