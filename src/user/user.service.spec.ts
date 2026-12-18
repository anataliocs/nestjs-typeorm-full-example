import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UserService } from './user.service';
import { User } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

describe('UserService', () => {
  let service: UserService;
  const repository = {
    save: jest.fn(),
    find: jest.fn(),
    findOneBy: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
  const user: User = {
    id: 1,
    firstName: 'Ada',
    lastName: 'Lovelace',
    isActive: true,
  };

  beforeEach(async () => {
    Object.values(repository).forEach((fn) => fn.mockReset());
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: getRepositoryToken(User), useValue: repository },
      ],
    }).compile();

    service = module.get(UserService);
  });

  it('create should save the user', async () => {
    repository.save.mockResolvedValue(user);
    const dto = { firstName: 'Ada', lastName: 'Lovelace' } as CreateUserDto;

    await expect(service.create(dto)).resolves.toBe(user);
    expect(repository.save).toHaveBeenCalledWith(dto);
  });

  it('findAll should return every user', async () => {
    repository.find.mockResolvedValue([user]);

    await expect(service.findAll()).resolves.toEqual([user]);
  });

  it('findOne should look the user up by id', async () => {
    repository.findOneBy.mockResolvedValue(user);

    await expect(service.findOne(1)).resolves.toBe(user);
    expect(repository.findOneBy).toHaveBeenCalledWith({ id: 1 });
  });

  it('update should update the user by id', async () => {
    repository.update.mockResolvedValue({ affected: 1 });
    const dto = { isActive: false } as UpdateUserDto;

    await expect(service.update(1, dto)).resolves.toEqual({ affected: 1 });
    expect(repository.update).toHaveBeenCalledWith(1, dto);
  });

  it('remove should delete the user by id', async () => {
    repository.delete.mockResolvedValue({ affected: 1 });

    await expect(service.remove(1)).resolves.toEqual({ affected: 1 });
    expect(repository.delete).toHaveBeenCalledWith(1);
  });
});
