// Point d'entrée unique réexportant l'instance Firebase centralisée (évite toute double initialisation)
export {
  app,
  auth,
  AUTHORIZED_OWNER_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  isAuthorizedOwnerEmail,
  isOpenAccessEnabled,
  OperationType,
  setOpenAccessEnabled,
  testFirestoreConnection,
} from './services/firebase';
export type { FirestoreErrorInfo } from './services/firebase';
