// src/components/TablaInmobiliarias/inmobiliarias.table.jsx
// Preset de columnas para la tabla de inmobiliarias
// Dejamos de mostrar el ID interno en la tabla de inmobiliarias.
// El identificador visual pasa a ser el Nombre junto con otros datos.

export const inmobiliariasTablePreset = {
  columns: [
    {
      id: 'nombre',
      header: 'Nombre',
      accessor: (row) => row.nombre || '-',
      width: 240,
      sortable: true,
      align: 'center',
    },
    {
      id: 'estado',
      header: 'Estado',
      accessor: (row) => row.estado || 'OPERATIVO',
      width: 120,
      sortable: true,
      align: 'center',
    },
    {
      id: 'razonSocial',
      header: 'Razón Social',
      accessor: (row) => row.razonSocial || '-',
      width: 160,
      sortable: true,
      align: 'center',

    },
    {
      id: 'comxventa',
      header: 'Comisión x Venta (%)',
      accessor: (row) => row.comxventa ? `${row.comxventa}%` : '-',
      width: 180,
      sortable: true,
      align: 'center',
    },
    {
      id: 'contacto',
      header: 'Contacto',
      accessor: (row) => row.contacto || '-',
      width: 160,
      sortable: true,
      align: 'center',
    },
    // Prioridades - visible por default
    {
      id: 'prioridadesActivas',
      header: 'Prioridades Activas',
      accessor: (row) => row.prioridadesActivas ?? 0,
      width: 150,
      sortable: true,
      align: 'center',
    },
    // Prioridades - opcional
    {
      id: 'prioridadesTotales',
      header: 'Prioridades Totales',
      accessor: (row) => row.prioridadesTotales ?? 0,
      width: 150,
      sortable: true,
      align: 'center',
    },
    {
      id: 'maxPrioridadesActivas',
      header: 'Límite Prioridades',
      accessor: (row) => row.maxPrioridadesActivas ?? '-',
      width: 150,
      sortable: true,
      align: 'center',
    },
    // Reservas
    {
      id: 'reservasActivas',
      header: 'Reservas Activas',
      accessor: (row) => row.reservasActivas ?? 0,
      width: 140,
      sortable: true,
      align: 'center',
    },
    {
      id: 'reservasTotales',
      header: 'Reservas Totales',
      accessor: (row) => row.reservasTotales ?? row.cantidadReservas ?? 0,
      width: 140,
      sortable: true,
      align: 'center',
    },
    // Ventas
    {
      id: 'ventasActivas',
      header: 'Ventas Activas',
      accessor: (row) => row.ventasActivas ?? 0,
      width: 130,
      sortable: true,
      align: 'center',
    },
    {
      id: 'ventasTotales',
      header: 'Ventas Totales',
      accessor: (row) => row.ventasTotales ?? row.cantidadVentas ?? 0,
      width: 130,
      sortable: true,
      align: 'center',
    },
    // Fecha baja - ahora opcional (no default)
    {
      id: 'fechaBaja',
      header: 'Fecha Baja',
      accessor: (row) => row.fechaBaja || null,
      width: 140,
      sortable: true,
      align: 'center',
    },
  ],

  // Configuración por defecto
  defaultSort: { field: 'nombre', direction: 'asc' },
  defaultPageSize: 10,
  pageSizeOptions: [5, 10, 20, 50],

  // Configuración de selección
  selectKey: 'id',

  // Configuración de acciones
  actions: {
    view: {
      label: 'Ver',
      icon: 'eye',
      variant: 'outline-primary',
      permission: 'AGENCY_VIEW'
    },
    edit: {
      label: 'Editar',
      icon: 'pencil',
      variant: 'outline-warning',
      permission: 'AGENCY_EDIT'
    },
    delete: {
      label: 'Eliminar',
      icon: 'trash',
      variant: 'outline-danger',
      permission: 'AGENCY_DELETE'
    },
    ventas: {
      label: 'Ver Ventas',
      icon: 'graph-up',
      variant: 'outline-info',
      permission: 'SALE_VIEW',
      action: 'navigate',
      path: '/ventas'
    }
  }
};
