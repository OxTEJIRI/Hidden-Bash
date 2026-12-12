import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

// Seconds each player gets to bid or pass before anyone can push the game on.
const PHASE_SECONDS = Number(process.env.PHASE_SECONDS ?? 120);

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;

  const deployed = await deploy("HiddenBash", {
    from: deployer,
    args: [PHASE_SECONDS],
    log: true,
  });

  console.log(`HiddenBash contract: `, deployed.address);
};
export default func;
func.id = "deploy_hiddenBash"; // id required to prevent reexecution
func.tags = ["HiddenBash"];
